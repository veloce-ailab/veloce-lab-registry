import type { LocalizedText, PluginCategory } from "./types.ts";

export interface CuratedOverride {
  title?: LocalizedText;
  description?: LocalizedText;
  category?: PluginCategory;
  icon?: string;
  verified?: boolean;
  hidden?: boolean;
}

/**
 * Packages that should never appear in the marketplace (internal shared libraries,
 * core runtime packages, or blocked packages).
 */
export const HIDDEN_PACKAGES = new Set<string>([
  "@velocelab/database-core",
  "@velocelab/shared",
  "@velocelab/types",
  "@velocelab/sdk",
]);

/** Explicitly blocked packages (security/spam). */
export const BLOCKED_PACKAGES = new Set<string>([]);

/**
 * Official curated metadata overrides for @velocelab/* plugins so they show
 * clean localized titles and categories immediately even before every package
 * adds a `velocelab` field to its package.json.
 */
export const CURATED_PACKAGES: Record<string, CuratedOverride> = {
  "@velocelab/device-ssh": {
    title: { zh: "SSH 远程设备", en: "SSH Remote Device" },
    description: { zh: "通过 SSH 连接驱动远程工作区、文件浏览、Git 与命令执行", en: "Drive remote workspaces, file browsing, Git, and commands over SSH" },
    category: "device",
    icon: "server",
    verified: true,
  },
  "@velocelab/device-local": {
    title: { zh: "本地设备", en: "Local Device" },
    description: { zh: "将当前宿主服务器作为本地工作区设备", en: "Use the host server itself as a local workspace device" },
    category: "device",
    icon: "laptop",
    verified: true,
  },
  "@velocelab/ssh": {
    title: { zh: "SSH 连接管理", en: "SSH Connections" },
    description: { zh: "持久 SSH 会话管理、侧边栏面板与 AI 远程工具", en: "Persistent SSH sessions, sidebar panel, and AI remote tools" },
    category: "tool",
    icon: "terminal",
    verified: true,
  },
  "@velocelab/chat-side-ask": {
    title: { zh: "划词旁问", en: "Side Ask" },
    description: { zh: "选中对话任意片段发起临时追问，不污染主上下文", en: "Ask quick side questions on selected text without polluting main chat" },
    category: "chat",
    icon: "message-circle-question",
    verified: true,
  },
  "@velocelab/chat-timeline": {
    title: { zh: "对话时间轴", en: "Chat Timeline" },
    description: { zh: "在对话右侧快速定位历史消息节点", en: "Quick jump timeline for chat conversation history" },
    category: "chat",
    icon: "git-commit-vertical",
    verified: true,
  },
  "@velocelab/chat-git": {
    title: { zh: "Git 源代码管理", en: "Source Control (Git)" },
    description: { zh: "在聊天侧边栏查看差异、暂存、提交与切换分支", en: "View diffs, stage, commit, and manage Git branches in chat sidebar" },
    category: "chat",
    icon: "git-branch",
    verified: true,
  },
  "@velocelab/chat-terminal": {
    title: { zh: "集成终端", en: "Integrated Terminal" },
    description: { zh: "在聊天侧边栏运行工作区终端命令", en: "Run workspace terminal commands in the chat sidebar" },
    category: "chat",
    icon: "terminal",
    verified: true,
  },
  "@velocelab/chat-files": {
    title: { zh: "工作区文件浏览器", en: "Workspace Files" },
    description: { zh: "在聊天侧边栏浏览与编辑工作区文件", en: "Browse and edit workspace files in the chat sidebar" },
    category: "chat",
    icon: "folder",
    verified: true,
  },
  "@velocelab/quota-monitor": {
    title: { zh: "渠道余额与用量监控", en: "Quota & Balance Monitor" },
    description: { zh: "在状态栏实时查看模型渠道余额与消耗趋势", en: "Monitor model channel balances and token usage in the status bar" },
    category: "ui",
    icon: "gauge",
    verified: true,
  },
  "@velocelab/browser": {
    title: { zh: "浏览器自动化", en: "Browser Automation" },
    description: { zh: "为 AI 提供网页浏览、截图与交互能力", en: "Give AI web browsing, screenshot, and page interaction tools" },
    category: "tool",
    icon: "globe",
    verified: true,
  },
  "@velocelab/knowledge": {
    title: { zh: "知识库 (RAG)", en: "Knowledge Base" },
    description: { zh: "上传文档并构建会话级检索增强知识库", en: "Upload documents and attach retrieval knowledge bases to chats" },
    category: "storage",
    icon: "book-open",
    verified: true,
  },
  "@velocelab/memory": {
    title: { zh: "长期记忆", en: "Long-Term Memory" },
    description: { zh: "跨会话持久化用户偏好与事实记忆", en: "Persist user preferences and facts across chat sessions" },
    category: "storage",
    icon: "brain",
    verified: true,
  },
  "@velocelab/auth-google": {
    title: { zh: "Google 登录", en: "Google OAuth" },
    description: { zh: "启用 Google OAuth 第三方账号登录", en: "Enable Google OAuth sign-in" },
    category: "auth",
    icon: "shield",
    verified: true,
  },
  "@velocelab/auth-oidc": {
    title: { zh: "OIDC 单点登录", en: "OIDC SSO" },
    description: { zh: "对接自定义 OpenID Connect 身份提供商", en: "Connect custom OpenID Connect identity providers" },
    category: "auth",
    icon: "key-round",
    verified: true,
  },
};

export function inferCategory(name: string, keywords: string[] = []): PluginCategory {
  const lower = name.toLowerCase();
  const kw = new Set(keywords.map((k) => k.toLowerCase()));
  if (lower.includes("adapter-") || kw.has("adapter")) return "adapter";
  if (lower.includes("device-") || kw.has("device") || kw.has("connector")) return "device";
  if (lower.includes("auth-") || kw.has("auth") || kw.has("oauth")) return "auth";
  if (lower.includes("chat-") || kw.has("chat")) return "chat";
  if (lower.includes("channel") || kw.has("channel")) return "channel";
  if (lower.includes("sqlite") || lower.includes("postgres") || lower.includes("mysql") || lower.includes("cache") || lower.includes("memory") || lower.includes("knowledge")) {
    return "storage";
  }
  if (lower.includes("topbar") || lower.includes("statusbar") || lower.includes("sidebar") || lower.includes("quota") || lower.includes("pwa")) {
    return "ui";
  }
  if (lower.includes("tool") || lower.includes("browser") || lower.includes("ssh") || lower.includes("mcp") || lower.includes("skill")) {
    return "tool";
  }
  return "other";
}
