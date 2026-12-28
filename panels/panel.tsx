import {
  atom,
  Badge,
  Box,
  Button,
  CodeView,
  Collapsible,
  Heading,
  Image,
  Markdown,
  plugin,
  read,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext,
} from 'orca';

type RemoteInfo = {
  checking: boolean;
  checkedAt: number | null;
  latestVersion: string | null;
  latestTag: string | null;
  notes: string;
  releaseUrl: string | null;
  source: string | null;
  hasUpdate: boolean;
  error: string | null;
};

type ApprovalInfo = {
  fingerprint: string | null;
  command: string;
  capabilities?: string[];
};

type UpdateReceipt = {
  ok?: boolean;
  status: 'running' | 'succeeded' | 'approval_required' | 'failed' | 'dev_plugin' | 'in_progress';
  code?: string;
  message?: string;
  pluginKey?: string;
  fromVersion?: string | null;
  targetVersion?: string | null;
  approval?: ApprovalInfo;
};

type CategorizedNotes = {
  features: string[];
  fixes: string[];
  upgradeTips: string[];
};

type ChangelogEntry = CategorizedNotes & {
  version: string;
  date: string | null;
};

type OpenActionResult = {
  ok?: boolean;
  error?: string;
};

type SurfaceReportItem = {
  relevant: boolean;
  status: 'ready' | 'auto_fixable' | 'needs_consent' | 'manual_required' | 'unsupported_os';
  badge: string;
  summary: string;
};

type ManualGuideItem = {
  id: string;
  surface: string;
  title: string;
  why: string;
  steps: string[];
  resumeHint?: string;
};

type EnvironmentReport = {
  ok: boolean;
  checkedAt: number;
  projectName: string | null;
  surfaces: Record<'web' | 'miniapp' | 'ios' | 'android' | 'harmony', SurfaceReportItem>;
  manualGuides: ManualGuideItem[];
  redLines?: string[];
};

type PanelState = {
  currentVersion: string;
  pluginKey: string;
  isDev: boolean;
  server: {
    ok: boolean;
    port: number;
    origin: string;
    version: string | null;
    projectDir: string | null;
    projectName: string | null;
    projects: Array<{ slug?: string; projectDir?: string }>;
  };
  remote: RemoteInfo;
  updating: boolean;
  receipt: UpdateReceipt | null;
  changelog?: {
    current: ChangelogEntry | null;
    history: ChangelogEntry[];
    remote: CategorizedNotes | null;
  };
};

const stateAtom = atom<PanelState | null>(null);
const loadingAtom = atom<boolean>(true);
const busyAtom = atom<boolean>(false);
const errorAtom = atom<string | null>(null);
const localReceiptAtom = atom<UpdateReceipt | null>(null);
const copiedPromptAtom = atom<'connect' | 'install' | 'prepare' | null>(null);
const envReportAtom = atom<EnvironmentReport | null>(null);
const envCheckingAtom = atom<boolean>(false);

export const CONNECT_AI_PROMPT =
  '请调用 miyoo-canvas 的 miyoo_guide，帮我把当前项目连接到 MiYoo 画板（未初始化则先初始化），并告知当前画板状态。';

export const INSTALL_PLUGIN_PROMPT =
  '请帮我安装 MiYoo Canvas 插件：1) 先检查 Orca 版本（需 ≥ 1.4.276）与 Node 版本（需 ≥ 22.13）；2) 执行 `orca plugin install zhoujieh/miyoo-canvas`；3) 若返回 `approval_required` 授权确认提示，必须先用大白话向我解释所需权限并征得我同意，得到同意后再带 `--approve` 重跑，绝不要静默通过授权；4) 执行 `orca plugin list` 核对安装状态；5) 安装成功后提醒我新开 Agent 会话以加载 MiYoo 工具，并告诉我下一句可直接发：「用 MiYoo 画布看看我的项目」。若失败请按以下常见原因自查并告知我：Node 版本低于 22.13、端口 47631 被占用、或尚未完成授权确认。';

export const PREPARE_SURFACES_PROMPT =
  '请帮我整备本机多端画布环境（严格遵守三档安全红线，绝不静默修改我的业务代码）：1) 先调用 miyoo_doctor({ action: "diagnose" }) 体检 Web/小程序/iOS/Android/鸿蒙工具链；2) 零风险事项（自动寻路、拉起已安装模拟器、采集完立刻单端关闭释放内存）直接替我完成；3) 若需要补装本机工具，先用大白话说明内容与体积并征得我同意，再带 confirm: true 和匹配 planHash 执行；若为运行模拟器需要微调业务项目文件，必须先用 miyoo_ask_user 列清改哪几个文件、改几行、是否影响正式逻辑与还原方式，我不同意就退回我手动打开页面、你只无侵入抓图；4) 若缺少系统权限、手机 USB 信任弹窗、VPN 或私有凭证，请按 manualGuides 用大白话告诉我点哪几步，绝不伪造登录态或绕过鉴权。';

let copiedResetTimer: ReturnType<typeof setTimeout> | null = null;

function clearCopiedTimer() {
  if (copiedResetTimer !== null) {
    clearTimeout(copiedResetTimer);
    copiedResetTimer = null;
  }
}

async function refreshState() {
  const next = (await plugin.request('miyoo.getState')) as PanelState;
  set(stateAtom, next);
  if (next && typeof next === 'object') {
    set(localReceiptAtom, null);
  }
  set(errorAtom, null);
  return next;
}

export function setup(ctx: PanelContext) {
  const sub = plugin.on('miyoo.stateChanged', (payload) => {
    if (payload && typeof payload === 'object') {
      const next = payload as PanelState;
      set(stateAtom, next);
      if (next.receipt || !next.updating) {
        set(localReceiptAtom, null);
      }
      set(loadingAtom, false);
    }
  });
  ctx.subscriptions.push(sub);
  ctx.subscriptions.push({ dispose: clearCopiedTimer });

  void refreshState()
    .catch((err) => {
      set(errorAtom, err instanceof Error ? err.message : String(err));
    })
    .finally(() => {
      set(loadingAtom, false);
    });
}

async function runAction(fn: () => Promise<void>) {
  if (read(busyAtom)) return;
  set(busyAtom, true);
  set(errorAtom, null);
  try {
    await fn();
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err));
  } finally {
    set(busyAtom, false);
  }
}

async function handleOpenCanvas(requestName: 'miyoo.openOrcaTab' | 'miyoo.openSystem') {
  const res = (await plugin.request(requestName)) as OpenActionResult | null;
  if (!res || res.ok === false) {
    throw new Error(res?.error || '打开画布失败，请检查本地画布服务状态后重试。');
  }
  await refreshState().catch(() => null);
}

async function copyPromptToClipboard(text: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to worker clipboard helper when browser clipboard is unavailable
    }
  }
  const res = (await plugin.request('miyoo.copyText', { text })) as OpenActionResult | null;
  if (!res || res.ok === false) {
    throw new Error(res?.error || '复制失败，请手动复制上方提示词。');
  }
}

async function handleCopyPrompt(target: 'connect' | 'install' | 'prepare', text: string) {
  set(errorAtom, null);
  try {
    await copyPromptToClipboard(text);
    set(copiedPromptAtom, target);
    clearCopiedTimer();
    copiedResetTimer = setTimeout(() => {
      copiedResetTimer = null;
      set(copiedPromptAtom, null);
    }, 2000);
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err));
  }
}

function formatBulletMarkdown(items: string[]) {
  return items.map(item => `- ${item}`).join('\n');
}

function CategorizedNotesBlock({ notes, showTips = true }: { notes: CategorizedNotes; showTips?: boolean }) {
  const hasFeatures = notes.features.length > 0;
  const hasFixes = notes.fixes.length > 0;
  const hasTips = showTips && notes.upgradeTips.length > 0;

  if (!hasFeatures && !hasFixes && !hasTips) {
    return <Text size="xs" muted>暂无更新条目说明。</Text>;
  }

  return (
    <Stack gap="sm">
      {hasFeatures && (
        <Stack gap="xs">
          <Text size="xs" weight="semibold" tone="accent">新增功能</Text>
          <Markdown content={formatBulletMarkdown(notes.features)} />
        </Stack>
      )}
      {hasFixes && (
        <Stack gap="xs">
          <Text size="xs" weight="semibold">优化与修复</Text>
          <Markdown content={formatBulletMarkdown(notes.fixes)} />
        </Stack>
      )}
      {hasTips && (
        <Text size="xs" tone="warning">{`提示：${notes.upgradeTips.join(' ')}`}</Text>
      )}
    </Stack>
  );
}

function surfaceTone(status: SurfaceReportItem['status']): 'success' | 'accent' | 'warning' | 'neutral' {
  if (status === 'ready') return 'success';
  if (status === 'auto_fixable') return 'accent';
  if (status === 'needs_consent' || status === 'manual_required') return 'warning';
  return 'neutral';
}

const SURFACE_LABELS: ReadonlyArray<readonly ['web' | 'miniapp' | 'ios' | 'android' | 'harmony', string]> = [
  ['web', 'Web'],
  ['miniapp', '小程序'],
  ['ios', 'iOS'],
  ['android', 'Android'],
  ['harmony', '鸿蒙'],
];

async function handleCheckEnvironment() {
  if (read(envCheckingAtom)) return;
  set(envCheckingAtom, true);
  set(errorAtom, null);
  try {
    const res = (await plugin.request('miyoo.checkEnvironment')) as EnvironmentReport | null;
    if (!res || !res.surfaces) {
      throw new Error('环境体检未返回有效结果，请稍后重试。');
    }
    set(envReportAtom, res);
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err));
  } finally {
    set(envCheckingAtom, false);
  }
}

export default function MiyooStatusPanel() {
  const loading = read(loadingAtom);
  const state = read(stateAtom);
  const busy = read(busyAtom);
  const actionError = read(errorAtom);
  const localReceipt = read(localReceiptAtom);
  const copiedPrompt = read(copiedPromptAtom);
  const envReport = read(envReportAtom);
  const envChecking = read(envCheckingAtom);

  if (loading && !state) {
    return (
      <Stack gap="md">
        <Row gap="sm" align="center">
          <Spinner label="加载状态" />
          <Text size="sm" muted>正在读取 MiYoo Canvas 状态…</Text>
        </Row>
      </Stack>
    );
  }

  if (!state) {
    return (
      <Stack gap="sm">
        <Text size="xs" tone="warning">{actionError || '无法读取插件状态，请稍后重试。'}</Text>
        <Button variant="ghost" size="xs" icon="refresh" onPress={() => void runAction(async () => { await refreshState(); })}>
          重试
        </Button>
      </Stack>
    );
  }

  const remote = state.remote;
  const receipt = localReceipt ?? state.receipt;
  const hasUpdate = Boolean(remote?.hasUpdate && remote?.latestVersion);
  const projectCount = state.server.projects?.length ?? 0;
  const projectLabel = projectCount > 1
    ? `${projectCount} 个项目`
    : (state.server.projectName || '待打开');
  const statusLine = `${state.server.ok ? '运行中' : '按需启动'} · ${projectLabel}`;

  const currentChangelog = state.changelog?.current ?? null;
  const historyChangelog = state.changelog?.history ?? [];
  const changelogTitle = currentChangelog
    ? `更新日志 · v${currentChangelog.version}`
    : `更新日志 · v${state.currentVersion}`;

  const handleRunUpdate = () => void runAction(async () => {
    try {
      const res = (await plugin.request('miyoo.runUpdate', {
        targetVersion: remote.latestVersion,
      })) as UpdateReceipt;
      set(localReceiptAtom, res);
      await refreshState();
    } catch (err) {
      let recovered = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        try {
          const next = await refreshState();
          if (
            next?.receipt?.status === 'succeeded' ||
            next?.receipt?.status === 'running' ||
            next?.updating ||
            next?.receipt
          ) {
            recovered = true;
            break;
          }
        } catch {
          // Worker may still be restarting
        }
      }
      if (!recovered) {
        throw err;
      }
    }
  });

  const isUpdating = Boolean(state.updating || receipt?.status === 'running');
  const hasNotice = Boolean(
    hasUpdate ||
      isUpdating ||
      receipt?.status === 'approval_required' ||
      receipt?.status === 'succeeded' ||
      receipt?.status === 'failed' ||
      receipt?.status === 'dev_plugin' ||
      actionError,
  );

  return (
    <Stack gap="sm">
      {/* 块 1 · 顶部入口 */}
      <Box padding="sm" radius="md" background="card">
        <Stack gap="sm">
          <Row justify="between" align="center" gap="xs">
            <Row gap="xs" align="center">
              <Image src="assets/icon-512.png" alt="MiYoo" size="xs" fit="contain" rounded />
              <Heading level={2}>MiYoo Canvas</Heading>
              <Text size="xs" muted>{`v${state.currentVersion}`}</Text>
            </Row>
            <Button
              variant="ghost"
              size="xs"
              icon="refresh"
              disabled={busy || remote?.checking}
              onPress={() => void runAction(async () => {
                const next = (await plugin.request('miyoo.checkUpdate')) as PanelState;
                set(stateAtom, next);
              })}
            >
              {remote?.checking ? '检查中…' : '检查更新'}
            </Button>
          </Row>

          <Row gap="xs" align="center" wrap>
            <Button
              tone="accent"
              size="sm"
              icon="layers"
              disabled={busy}
              onPress={() => void runAction(async () => {
                await handleOpenCanvas('miyoo.openOrcaTab');
              })}
            >
              打开画布
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon="open-external"
              disabled={busy}
              onPress={() => void runAction(async () => {
                await handleOpenCanvas('miyoo.openSystem');
              })}
            >
              浏览器打开
            </Button>
            <Text size="xs" muted truncate>{statusLine}</Text>
          </Row>

          {hasNotice && (
            <Stack gap="xs">
              {hasUpdate && !isUpdating && (
                <Row justify="between" align="center" gap="xs" wrap>
                  <Text size="xs" tone="warning">
                    {state.isDev
                      ? `发现新版 v${remote.latestVersion}（开发态请源码更新）`
                      : `发现新版本 v${remote.latestVersion}`}
                  </Text>
                  {!state.isDev && (
                    <Button
                      tone="accent"
                      size="xs"
                      icon="download"
                      disabled={busy || state.updating}
                      onPress={handleRunUpdate}
                    >
                      更新
                    </Button>
                  )}
                </Row>
              )}

              {isUpdating && (
                <Row gap="xs" align="center">
                  <Spinner label="更新中" />
                  <Text size="xs" tone="warning">正在更新，完成后自动同步…</Text>
                </Row>
              )}

              {receipt?.status === 'approval_required' && (
                <Stack gap="xs">
                  <Text size="xs" tone="warning">
                    {receipt.message || '需要批准新权限后才能完成更新'}
                  </Text>
                  <CodeView
                    code={receipt.approval?.command || `orca plugin update ${state.pluginKey} --approve <fingerprint>`}
                    language="bash"
                    label="批准命令"
                    wrap
                  />
                </Stack>
              )}

              {receipt?.status === 'succeeded' && (
                <Text size="xs" tone="warning">
                  {receipt.message || '插件已更新到最新版本'}
                </Text>
              )}

              {(receipt?.status === 'failed' || receipt?.status === 'dev_plugin') && (
                <Text size="xs" tone="warning">
                  {receipt.message || (receipt.status === 'dev_plugin' ? '开发态插件请在源码工作区构建更新' : '更新未完成，请稍后重试')}
                </Text>
              )}

              {actionError && (
                <Text size="xs" tone="warning">{actionError}</Text>
              )}
            </Stack>
          )}
        </Stack>
      </Box>

      {/* 块 2 · 快速上手引导 */}
      <Box padding="sm" radius="md" background="card">
        <Stack gap="xs">
          <Text size="xs" weight="semibold" muted>开始使用</Text>

          <Row justify="between" align="center" gap="xs">
            <Text size="sm">安装插件</Text>
            <Button
              variant="ghost"
              tone={copiedPrompt === 'install' ? 'success' : 'neutral'}
              size="xs"
              icon={copiedPrompt === 'install' ? 'check' : 'copy'}
              onPress={() => void handleCopyPrompt('install', INSTALL_PLUGIN_PROMPT)}
            >
              {copiedPrompt === 'install' ? '已复制' : '复制'}
            </Button>
          </Row>

          <Row justify="between" align="center" gap="xs">
            <Text size="sm">连接画布</Text>
            <Button
              variant="ghost"
              tone={copiedPrompt === 'connect' ? 'success' : 'neutral'}
              size="xs"
              icon={copiedPrompt === 'connect' ? 'check' : 'copy'}
              onPress={() => void handleCopyPrompt('connect', CONNECT_AI_PROMPT)}
            >
              {copiedPrompt === 'connect' ? '已复制' : '复制'}
            </Button>
          </Row>

          <Row justify="between" align="center" gap="xs">
            <Text size="sm">多端环境</Text>
            <Row gap="xs" align="center">
              <Button
                variant="ghost"
                size="xs"
                icon="refresh"
                disabled={busy || envChecking}
                onPress={() => void handleCheckEnvironment()}
              >
                {envChecking ? '体检中…' : '体检'}
              </Button>
              <Button
                variant="ghost"
                tone={copiedPrompt === 'prepare' ? 'success' : 'neutral'}
                size="xs"
                icon={copiedPrompt === 'prepare' ? 'check' : 'copy'}
                onPress={() => void handleCopyPrompt('prepare', PREPARE_SURFACES_PROMPT)}
              >
                {copiedPrompt === 'prepare' ? '已复制' : '复制整备'}
              </Button>
            </Row>
          </Row>

          {envReport && (
            <Stack gap="xs">
              {SURFACE_LABELS.map(([key, name]) => {
                const item = envReport.surfaces[key];
                if (!item) return null;
                return (
                  <Row key={key} justify="between" align="center" gap="xs">
                    <Text size="xs">{name}</Text>
                    <Badge tone={surfaceTone(item.status)}>{item.badge}</Badge>
                  </Row>
                );
              })}
              {envReport.manualGuides.length > 0 && (
                <Collapsible title={`需人工协助（${envReport.manualGuides.length}）`} defaultOpen={false}>
                  <Stack gap="xs">
                    {envReport.manualGuides.map((guide) => (
                      <Stack key={guide.id} gap="xs">
                        <Text size="xs" weight="semibold">{guide.title}</Text>
                        <Text size="xs" muted>{guide.why}</Text>
                        <Markdown content={formatBulletMarkdown(guide.steps)} />
                      </Stack>
                    ))}
                  </Stack>
                </Collapsible>
              )}
            </Stack>
          )}
        </Stack>
      </Box>

      {/* 块 3 · 默认折叠更新日志 */}
      <Collapsible title={changelogTitle} defaultOpen={false}>
        <Stack gap="sm">
          {currentChangelog ? (
            <CategorizedNotesBlock notes={currentChangelog} />
          ) : (
            <Text size="xs" muted>暂无当前版本的更新日志</Text>
          )}
          {historyChangelog.length > 0 && (
            <Collapsible title="历史版本" defaultOpen={false}>
              <Stack gap="sm">
                {historyChangelog.map((entry) => (
                  <Stack key={entry.version} gap="xs">
                    <Row justify="between" align="center" gap="xs">
                      <Text size="xs" weight="semibold">{`v${entry.version}`}</Text>
                      {entry.date && <Text size="xs" muted>{entry.date}</Text>}
                    </Row>
                    <CategorizedNotesBlock notes={entry} showTips={false} />
                  </Stack>
                ))}
              </Stack>
            </Collapsible>
          )}
        </Stack>
      </Collapsible>
    </Stack>
  );
}
