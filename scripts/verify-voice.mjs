#!/usr/bin/env node
/**
 * 本地语音链路真机音频烟测（零 Mock）：
 *   1. 用 macOS `say` + `afconvert` 合成 16kHz 单声道中文音频，追加 0.6s 尾静音；
 *   2. 直调 `createVoiceLocalAsrService` 按 0.5s 分片真实流式送入 sherpa-onnx；
 *   3. 断言非空、命中核心语义词、无连续 3 字以上叠字口吃；
 *   4. 送入 0.5s 纯静音断言零幻觉返回空；
 *   5. 若本地顺句模型就绪且未传 `--skip-polish`，直调 `createLocalPolishManager` 联测 1 次。
 *
 * 用法：node scripts/verify-voice.mjs [--home <dir>] [--prepare] [--skip-polish]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  VOICE_ASR_DEFAULT_SAMPLE_RATE,
  VOICE_ASR_MANIFEST_VERSION,
  createVoiceLocalAsrService,
  isVoiceAsrPlatformSupported,
} from '../packages/server/src/voice-local-asr.mjs';
import { createLocalPolishManager } from '../packages/server/src/voice-local-polish.mjs';

const SAMPLE_RATE = VOICE_ASR_DEFAULT_SAMPLE_RATE;
const BYTES_PER_SAMPLE = 2;
const CHUNK_BYTES = Math.round(SAMPLE_RATE * 0.5) * BYTES_PER_SAMPLE;
const TAIL_SILENCE_BYTES = Math.round(SAMPLE_RATE * 0.6) * BYTES_PER_SAMPLE;
const UTTERANCE = '把这个按钮的背景颜色改成浅蓝色，圆角调大一点';
const REQUIRED_KEYWORDS = ['按钮', '蓝', '圆角'];

function parseArgs(argv) {
  const opts = { home: '', prepare: false, skipPolish: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--prepare') opts.prepare = true;
    else if (arg === '--skip-polish') opts.skipPolish = true;
    else if (arg === '--home' && argv[i + 1]) opts.home = argv[++i];
    else if (arg.startsWith('--home=')) opts.home = arg.slice('--home='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/verify-voice.mjs [--home <dir>] [--prepare] [--skip-polish]');
      process.exit(0);
    } else throw new Error(`未知参数：${arg}`);
  }
  return opts;
}

function resolveVoiceHome(explicitHome) {
  if (explicitHome?.trim()) return path.resolve(explicitHome.trim());
  const envHome = process.env.MIYOO_HOME?.trim();
  if (envHome) return path.resolve(envHome);
  const candidates = [
    path.join(os.homedir(), '.miyoo-dev'),
    path.join(os.homedir(), '.miyoo'),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'voice-runtime', 'asr', VOICE_ASR_MANIFEST_VERSION))) return dir;
  }
  return candidates[1];
}

function extractWavPcm(wavBuffer) {
  if (wavBuffer.length < 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF' || wavBuffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('合成的 WAV 文件头无效');
  }
  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    if (chunkId === 'data') {
      return wavBuffer.subarray(dataStart, Math.min(dataStart + chunkSize, wavBuffer.length));
    }
    offset = dataStart + chunkSize + (chunkSize % 2);
  }
  throw new Error('合成的 WAV 文件缺少 data 块');
}

function synthesizeSpeechPcm(tmpDir, text) {
  const aiffPath = path.join(tmpDir, 'probe.aiff');
  const wavPath = path.join(tmpDir, 'probe.wav');
  execFileSync('say', ['-v', 'Tingting', '-r', '220', '-o', aiffPath, text], { stdio: ['ignore', 'ignore', 'pipe'] });
  execFileSync('afconvert', ['-f', 'WAVE', '-d', `LEI16@${SAMPLE_RATE}`, '-c', '1', aiffPath, wavPath], { stdio: ['ignore', 'ignore', 'pipe'] });
  return Buffer.concat([extractWavPcm(readFileSync(wavPath)), Buffer.alloc(TAIL_SILENCE_BYTES)]);
}

async function runStream(asr, pcmBuffer) {
  const { sessionId } = await asr.startSession({ sampleRate: SAMPLE_RATE, format: 'pcm_s16le' });
  try {
    for (let offset = 0; offset < pcmBuffer.length; offset += CHUNK_BYTES) {
      const slice = pcmBuffer.subarray(offset, Math.min(offset + CHUNK_BYTES, pcmBuffer.length));
      await asr.pushChunk({ sessionId, audioBase64: slice.toString('base64'), format: 'pcm_s16le' });
    }
    return await asr.finishSession({ sessionId });
  } catch (err) {
    await asr.cancelSession({ sessionId }).catch(() => {});
    throw err;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!isVoiceAsrPlatformSupported()) {
    throw new Error('本地流式语音真机烟测仅支持 Apple Silicon Mac（darwin-arm64）');
  }

  const miyooHomeDir = resolveVoiceHome(opts.home);
  let tmpDir = '';
  let asr = null;
  let polish = null;

  try {
    asr = createVoiceLocalAsrService({ miyooHomeDir });
    let status = asr.getStatus();
    if (status.state !== 'ready') {
      if (!opts.prepare) {
        throw new Error(`本地流式语音模型未就绪（目录：${miyooHomeDir}，state=${status.state}）。可加 --prepare 自动下载校验`);
      }
      console.log(`正在准备本地流式语音模型（${miyooHomeDir}）...`);
      const prep = asr.prepare();
      status = await prep.promise;
      if (status.state !== 'ready') {
        throw new Error(`模型准备失败：${status.error || status.state}`);
      }
    }

    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'miyoo-verify-voice-'));
    const speechPcm = synthesizeSpeechPcm(tmpDir, UTTERANCE);

    const asrStart = Date.now();
    const asrRes = await runStream(asr, speechPcm);
    const asrMs = Date.now() - asrStart;
    const text = String(asrRes?.text || '').trim();

    if (asrRes?.empty !== false || !text) {
      throw new Error(`ASR 识别为空：${JSON.stringify(asrRes)}`);
    }
    const missingKeywords = REQUIRED_KEYWORDS.filter((kw) => !text.includes(kw));
    if (missingKeywords.length > 0) {
      throw new Error(`ASR 未命中关键语义词 [${missingKeywords.join(', ')}]，实际识别："${text}"`);
    }
    if (/(.)\1{2,}/.test(text)) {
      throw new Error(`ASR 命中叠字口吃守卫（连续 3 次及以上重复单字）："${text}"`);
    }

    const silenceRes = await runStream(asr, Buffer.alloc(CHUNK_BYTES));
    if (silenceRes?.empty !== true || silenceRes?.text !== '') {
      throw new Error(`纯静音防幻觉断言失败：${JSON.stringify(silenceRes)}`);
    }

    let polishSummary = 'skip';
    if (!opts.skipPolish) {
      polish = createLocalPolishManager({ miyooHomeDir });
      if (polish.getStatus().state === 'ready') {
        let polishRes = await polish.polish({ mode: 'pause', text: `嗯那个${text}` });
        if (!polishRes?.ok || polishRes.degraded) {
          polishRes = await polish.polish({ mode: 'pause', text: `嗯那个${text}` });
        }
        if (!polishRes?.ok || !String(polishRes.text || '').trim()) {
          throw new Error(`本地顺句联测失败：${JSON.stringify(polishRes)}`);
        }
        polishSummary = `${polishRes.source}/${polishRes.latencyMs}ms "${polishRes.text.trim()}"`;
      } else {
        polishSummary = 'not_installed';
      }
    }

    console.log(
      `PASS verify:voice | manifest=${VOICE_ASR_MANIFEST_VERSION} | home=${miyooHomeDir} | asr="${text}" (${asrMs}ms) | silence=empty | polish=${polishSummary}`,
    );
  } finally {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
    if (asr) await asr.dispose().catch(() => {});
    if (polish) polish.dispose();
  }
}

main().catch((err) => {
  console.error(`FAIL verify:voice | ${err?.message || err}`);
  process.exit(1);
});
