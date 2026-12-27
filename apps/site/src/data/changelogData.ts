import type { LocalizedText } from '../i18n/LocaleContext';

export interface ChangelogEntry {
  kind: 'feature' | 'fix';
  title: LocalizedText;
  detail: LocalizedText;
  ref?: string;
}

export interface ChangelogRelease {
  version: string;
  date: string;
  headline: LocalizedText;
  entries: ChangelogEntry[];
}

export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: 'v0.15.0',
    date: '2026-12-27',
    headline: {
      'zh-CN': '本地流式语音听写与宿主无关总管底座',
      en: 'Local streaming voice dictation & host-agnostic bot hub',
    },
    entries: [
      {
        kind: 'feature',
        title: { 'zh-CN': '宿主无关 Bot 总管底座', en: 'Host-agnostic bot hub' },
        detail: {
          'zh-CN': '抽象常驻总管契约与默认路由，支持中途插话与会话回退',
          en: 'Unified persistent bot contract with mid-turn interruption and fallback routing',
        },
        ref: '#232',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '目标列表 Bot 入口与工具闭环', en: 'Target-list bot routing & tools' },
        detail: {
          'zh-CN': '对话目标合并在线 Bot，支持工具挂载、回滚与验收合入',
          en: 'Merged online bots into chat targets with tool mounting, rollback, and sign-off',
        },
        ref: '#233',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': 'Mac 本地流式语音听写', en: 'Offline Mac streaming dictation' },
        detail: {
          'zh-CN': '离线模型静默下载，支持边说边出字、静音防误出与热词纠错',
          en: 'Silent offline model download with live transcription, silence guard, and hotword correction',
        },
        ref: '#234',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '全局设置三卡悬浮面板', en: 'Three-card global settings overlay' },
        detail: {
          'zh-CN': '集中呈现主题外观、默认 Bot 与本地语音运行状态',
          en: 'Centralized appearance, default bot, and local voice status controls',
        },
        ref: '#236',
      },
      {
        kind: 'fix',
        title: { 'zh-CN': '本地语音精度与斜杠体验优化', en: 'Voice accuracy & slash command polish' },
        detail: {
          'zh-CN': '切换 fp32 修复中文叠字，支持句中触发斜杠且无匹配自动隐藏',
          en: 'Switched to fp32 to eliminate duplicated characters and refined inline slash triggers',
        },
        ref: '#235',
      },
    ],
  },
  {
    version: 'v0.14.1',
    date: '2026-12-26',
    headline: {
      'zh-CN': '空画布全局对话入口与全站键盘导航',
      en: 'Empty-canvas global chat & keyboard navigation',
    },
    entries: [
      {
        kind: 'feature',
        title: { 'zh-CN': '空画布全局 Chat 入口', en: 'Global empty-canvas chat' },
        detail: {
          'zh-CN': '无内容画布居中呈现统一输入框，落板后平滑退场',
          en: 'Centered input prompt on empty workspaces that gracefully yields once boards land',
        },
        ref: '#241',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '全站列表键盘导航与滑动高亮', en: 'Keyboard navigation & gliding highlight' },
        detail: {
          'zh-CN': 'Agent 选择、模型列表与左侧场景栏支持上下切换与平滑高亮',
          en: 'Consistent arrow navigation and gliding highlights across pickers and scene lists',
        },
        ref: '#240',
      },
      {
        kind: 'fix',
        title: { 'zh-CN': '属性面板默认右侧固定与锚点修复', en: 'Pinned inspector & anchor alignment' },
        detail: {
          'zh-CN': '首次默认钉住右侧，修复热更新气泡偏移与相邻直连折线',
          en: 'Pinned inspector by default and fixed HMR pin drift plus straight adjacent connectors',
        },
        ref: '#239',
      },
    ],
  },
  {
    version: 'v0.14.0',
    date: '2026-12-25',
    headline: {
      'zh-CN': '随行 AI 入口、统一头像钉与多端实时容器',
      en: 'Companion AI orb, unified avatar pins & multi-surface containers',
    },
    entries: [
      {
        kind: 'feature',
        title: { 'zh-CN': '随行 AI 入口与三态对话', en: 'Three-state companion AI' },
        detail: {
          'zh-CN': '微光悬浮球、胶囊输入与完整会话卡平滑形变及斜杠选能力',
          en: 'Smooth morphing between orb, pill composer, and full card with slash commands',
        },
        ref: '#130',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '统一头像钉与跨页下钻', en: 'Unified avatar pins & drill-down' },
        detail: {
          'zh-CN': '评论与样式修改收口为头像气泡，支持逐层定位与一键验收通过',
          en: 'Unified comments and style edits into avatar bubbles with instant verification',
        },
        ref: '#130',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '多端原生与小程序实时容器', en: 'Native & mini-app live containers' },
        detail: {
          'zh-CN': '支持 iOS 模拟器实时交互、多画板小程序池与离线控件树拾取',
          en: 'Live iOS simulator mirroring, mini-app board pool, and offline UI tree picking',
        },
        ref: '#130',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': 'MCP 2.0 渐进读写与拍板', en: 'MCP 2.0 progressive read/write' },
        detail: {
          'zh-CN': '新增按需摘要、单事务批量建板与会话拍板队列',
          en: 'Added compact summaries, atomic batch mutations, and decision queues',
        },
        ref: '#226',
      },
    ],
  },
  {
    version: 'v0.13.0',
    date: '2026-12-23',
    headline: {
      'zh-CN': '品牌升级为米由设计，统一单时间线撤销栈',
      en: 'Rebranded as MiYoo Canvas with unified undo timeline',
    },
    entries: [
      {
        kind: 'feature',
        title: { 'zh-CN': '统一单时间线撤销栈', en: 'Single-timeline undo stack' },
        detail: {
          'zh-CN': '画布操作、样式草稿、辅助线与未派发评论统一撤销重做',
          en: 'Unified undo and redo across boards, style drafts, guides, and unsent comments',
        },
        ref: '#200',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '渐进式建板与光标接力', en: 'Progressive board planning' },
        detail: {
          'zh-CN': '先摆空画板并逐页点亮，AI 光标自动接力下一块待建画板',
          en: 'Lay out building slots first and light each page as AI finishes it',
        },
        ref: '#224',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '两段式全选与顶层混选', en: 'Two-stage select & mixed drag' },
        detail: {
          'zh-CN': '分组内先全选本组再选顶层，支持混选整组拖动与单步撤销',
          en: 'Select inside section first then escalate, with single-step mixed drag undo',
        },
        ref: '#205',
      },
      {
        kind: 'fix',
        title: { 'zh-CN': '统一品牌命名体系', en: 'Unified brand naming' },
        detail: {
          'zh-CN': '仓内与插件统一更名为 MiYoo Canvas，兼容旧版平滑迁移',
          en: 'Standardized repository and plugin identity with smooth migration',
        },
        ref: '#199',
      },
    ],
  },
  {
    version: 'v0.12.8',
    date: '2026-12-23',
    headline: {
      'zh-CN': 'Markdown 无感编辑与全局一键收放面板',
      en: 'Inline Markdown editing & instant chrome toggle',
    },
    entries: [
      {
        kind: 'feature',
        title: { 'zh-CN': '文本 Markdown 与无感编辑', en: 'Inline Markdown canvas notes' },
        detail: {
          'zh-CN': '粘贴自动保留格式，双击原地编辑且零闪烁',
          en: 'Paste preserves formatting with flicker-free double-click inline editing',
        },
        ref: '#221',
      },
      {
        kind: 'feature',
        title: { 'zh-CN': '全局一键收放画布面板', en: 'One-key panel chrome toggle' },
        detail: {
          'zh-CN': '非输入态全场景按 Tab 收放周边面板不抢焦点',
          en: 'Press Tab anywhere outside inputs to reveal or hide surrounding panels',
        },
        ref: '#216',
      },
    ],
  },
  {
    version: 'v0.2.0',
    date: '2026-12-13',
    headline: {
      'zh-CN': '多项目独立域名与安装版状态恢复',
      en: 'Multi-project subdomains & session restoration',
    },
    entries: [
      {
        kind: 'feature',
        title: { 'zh-CN': '多项目同开与独立路由', en: 'Multi-project isolated routing' },
        detail: {
          'zh-CN': '每个项目拥有独立短名路径，在场光标、预览与修改单互不串页',
          en: 'Each project runs under its own slug path with isolated presence and drafts',
        },
      },
      {
        kind: 'fix',
        title: { 'zh-CN': '安装版重启自动回到上次项目', en: 'Restore last real project' },
        detail: {
          'zh-CN': '优先恢复工作区与上次使用的真实项目，避免回退示例',
          en: 'Automatically resumes active workspace projects instead of falling back to samples',
        },
      },
    ],
  },
  {
    version: 'v0.1.0',
    date: '2026-12-13',
    headline: {
      'zh-CN': '首个可用于真实项目的实时画布版本',
      en: 'First production-ready live canvas release',
    },
    entries: [
      {
        kind: 'feature',
        title: { 'zh-CN': '真实页面画板与元素检查', en: 'Live route boards & element inspector' },
        detail: {
          'zh-CN': '支持多端设备外壳、回环代理接入、元素点选与就地评论附件',
          en: 'Multi-device frames, loopback proxy bridge, element inspection, and media comments',
        },
      },
    ],
  },
];
