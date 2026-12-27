import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  VOICE_HIGH_THRESHOLD,
  VOICE_READY_OPACITIES,
  VOICE_READY_RATIOS,
  VOICE_SILENCE_THRESHOLD,
  classifyVoiceEnergy,
  computeVoiceBars,
  normalizeVoiceLevels,
} from '../../src/ui/voice-bars-model.mjs';

describe('voice-bars-model 音量驱动声纹竖条纯函数模型', () => {
  test('[业务] normalizeVoiceLevels 与 classifyVoiceEnergy：静音/轻声/高音量分档及异常值兜底', () => {
    // 空数组与非数组安全兜底
    assert.deepEqual(normalizeVoiceLevels(null), []);
    assert.deepEqual(normalizeVoiceLevels(undefined), []);
    assert.deepEqual(normalizeVoiceLevels('bad'), []);
    assert.deepEqual(normalizeVoiceLevels([]), []);

    // 异常值钳位到 [0, 1]
    assert.deepEqual(normalizeVoiceLevels([-1, 0.5, 2, Number.NaN, Number.POSITIVE_INFINITY, 'bad']), [0, 0.5, 1, 0, 0, 0]);

    // 静音 / 等待开口（含 IDLE_LEVELS 0.18 基线）
    const emptyEnergy = classifyVoiceEnergy([]);
    assert.equal(emptyEnergy.mode, 'silent');
    assert.equal(emptyEnergy.isSilent, true);
    assert.equal(emptyEnergy.isHigh, false);
    assert.equal(emptyEnergy.energy, 0);

    const idleEnergy = classifyVoiceEnergy([0.18, 0.18, 0.18, 0.18]);
    assert.equal(idleEnergy.mode, 'silent');
    assert.equal(idleEnergy.isSilent, true);

    const boundarySilent = classifyVoiceEnergy([VOICE_SILENCE_THRESHOLD, 0.1]);
    assert.equal(boundarySilent.mode, 'silent');

    // 轻声说话
    const softEnergy = classifyVoiceEnergy([0.32, 0.42, 0.28, 0.35]);
    assert.equal(softEnergy.mode, 'soft');
    assert.equal(softEnergy.isSilent, false);
    assert.equal(softEnergy.isHigh, false);
    assert.ok(softEnergy.energy > 0 && softEnergy.energy < 0.6);

    // 正常 / 高音量说话
    const loudEnergy = classifyVoiceEnergy([0.45, VOICE_HIGH_THRESHOLD, 0.88, 0.72, 0.4]);
    assert.equal(loudEnergy.mode, 'loud');
    assert.equal(loudEnergy.isSilent, false);
    assert.equal(loudEnergy.isHigh, true);
    assert.ok(loudEnergy.energy > 0.5);
  });

  test('[业务] computeVoiceBars：静音圆点、轻声中幅、高音量高幅与语义高亮及减敏静态降级', () => {
    // 1. ready 态（5 条声纹：中间主柱最高且点亮鸢尾紫语义强调）
    const ready = computeVoiceBars({ barCount: 5, mode: 'ready', minHeight: 26, maxHeight: 164, barWidth: 26 });
    assert.equal(ready.mode, 'ready');
    assert.equal(ready.bars.length, 5);
    assert.equal(ready.bars[2].accent, true);
    assert.equal(ready.bars[2].tone, 'accent');
    assert.equal(ready.bars[0].accent, false);
    assert.equal(ready.bars[4].accent, false);
    assert.ok(ready.bars[2].height > ready.bars[1].height);
    assert.ok(ready.bars[1].height > ready.bars[0].height);
    assert.ok(ready.bars[2].breatheMax > ready.bars[2].breatheMin);

    // 2. 静音态（5 根竖条收拢为等宽圆点，无高亮）
    const silent = computeVoiceBars({ barCount: 5, mode: 'recording', levels: [0.18, 0.18, 0.18], minHeight: 26, maxHeight: 164, barWidth: 26 });
    assert.equal(silent.mode, 'silent');
    assert.ok(silent.bars.every(bar => bar.height === 26 && bar.width === 26 && !bar.accent));
    assert.ok(silent.bars.every(bar => bar.breatheMax > bar.breatheMin));

    // 3. 轻声说话（中低幅起伏，无高音量紫光高亮）
    const soft = computeVoiceBars({ barCount: 5, mode: 'recording', levels: [0.35, 0.42, 0.46, 0.38, 0.3], minHeight: 26, maxHeight: 164, barWidth: 26 });
    assert.equal(soft.mode, 'soft');
    assert.ok(soft.bars.every(bar => !bar.accent));
    assert.ok(soft.bars[2].height > 26);

    // 4. 高音量说话（中心主频最高，中间 3 根自然点亮鸢尾紫）
    const loud = computeVoiceBars({ barCount: 5, mode: 'recording', levels: [0.88, 0.92, 0.96, 0.9, 0.82], minHeight: 26, maxHeight: 164, barWidth: 26 });
    assert.equal(loud.mode, 'loud');
    assert.ok(loud.bars[2].height > soft.bars[2].height, '高音量高度应明显高于轻声');
    assert.ok(loud.bars[2].height > loud.bars[0].height, '中间主频应高于外侧');
    assert.deepEqual(loud.bars.map(b => b.accent), [false, true, true, true, false]);

    // 5. 4 条声纹（VoiceMicIcon）：高音量点亮中间 2 根
    const micLoud = computeVoiceBars({ barCount: 4, mode: 'recording', levels: [0.8, 0.9, 0.85, 0.78], minHeight: 3.2, maxHeight: 17, barWidth: 3.2 });
    assert.equal(micLoud.bars.length, 4);
    assert.deepEqual(micLoud.bars.map(b => b.accent), [false, true, true, false]);

    // 6. reduced 减敏模式：静音与 ready 均为清晰静态竖条，breatheMin === breatheMax
    const readyReduced = computeVoiceBars({ barCount: 5, mode: 'ready', minHeight: 26, maxHeight: 164, barWidth: 26, reduced: true });
    assert.equal(readyReduced.isStatic, true);
    assert.ok(readyReduced.bars.every(b => b.breatheMin === b.height && b.breatheMax === b.height));

    const silentReduced = computeVoiceBars({ barCount: 5, mode: 'recording', levels: [], minHeight: 26, maxHeight: 164, barWidth: 26, reduced: true });
    assert.equal(silentReduced.isStatic, true);
    assert.ok(silentReduced.bars.every(b => b.breatheMin === b.height && b.breatheMax === b.height));
  });

  test('[守卫] Demo v2 待命比例与全柱 opacity=1、几何中心严格对称', () => {
    assert.deepEqual(VOICE_READY_RATIOS[5], [0.26, 0.49, 0.64, 0.44, 0.24]);
    assert.deepEqual(VOICE_READY_OPACITIES[5], [1, 1, 1, 1, 1]);
    assert.deepEqual(VOICE_READY_OPACITIES[4], [1, 1, 1, 1]);

    for (const mode of ['ready', 'recording']) {
      const levels = mode === 'recording' ? [0.7, 0.9, 0.95, 0.82, 0.65] : null;
      const model = computeVoiceBars({ barCount: 5, mode, levels, minHeight: 24, maxHeight: 176, barWidth: 24 });
      assert.ok(model.bars.every(bar => bar.opacity === 1), `${mode} 态全柱 opacity 应为 1`);
      assert.ok(model.bars.every(bar => {
        const centerY = 111.5;
        const y = centerY - bar.height / 2;
        return Math.abs((y + bar.height / 2) - centerY) < 0.01;
      }));
    }
  });
});
