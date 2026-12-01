"use client"

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { AntigravityMarkdown } from "./antigravity-markdown"
import { AgentBridge, type WorkspaceEntry } from "@/app/utils/agent-bridge"
import { onAuthStateChanged } from "firebase/auth"
import { auth } from "@/lib/firebase"
import { SettingsModal } from "./settings-modal"
import { SkillsModal } from "./skills-modal"
import { FeedbackModal } from "./feedback-modal"
import { IntegratedTerminalPanel } from "./integrated-terminal-panel"
import { localModelsBridge, type InstalledOllamaModel } from "@/app/utils/local-models-bridge"
import { BookOpenText, Check, CheckCircle2, Code2, FolderOpen, GitBranch as GitBranchIcon, History, MessageSquare, Moon, Plus, Settings2, Sparkles, Wrench, FileText, GitPullRequest, TestTube2, Eraser, Hand, ShieldCheck, ShieldAlert, ThumbsUp, ThumbsDown, Clipboard, Search, Pencil, BriefcaseBusiness } from "lucide-react"
import { DesktopTitlebar } from "./desktop-titlebar"
import { ProviderModelPicker, type ModelChoice } from "./provider-model-picker"
import { WorkspaceInspector, type PlanStep, type WorkspaceChange } from "./workspace-inspector"
import { NightShiftPanel } from "./night-shift-panel"
import { TuraenLogo } from "@/components/brand/turaen-logo"
import { CommandPalette } from "./command-palette"
import { UpgradeModal } from "./upgrade-modal"
import { canAttachFiles, getPlanState, hasUnlimitedQuota, isPro, nextPlanName, requiresProForModel, requiresProForSlashCommand, savePlanState, type PlanState } from "@/lib/plan-entitlements"
import { LOCAL_OLLAMA_LARGE_NUM_CTX, LOCAL_OLLAMA_NUM_CTX, packLocalConversation, truncateLocalText } from "@/lib/local-context"
import { formatAgentReplyForChat, planActiveIndex, sanitizeAgentChatContent, toAgentModelReply, type AgentModelReply, type ParsedAgentReply } from "@/lib/agent-reply"
import { stripToolXml } from "@/lib/agent-tools"
import { analyzePromptReadiness, refinePromptForExecution, SAFE_VERIFICATION_COMMANDS, type PromptReadiness } from "@/lib/prompt-guard"
import { getModelCapabilityProfile, isCompactModel, type ModelCapabilityProfile } from "@/lib/model-capabilities"
import {
  ALLOWED_CLOUD_MODEL,
  ALLOWED_CLOUD_MODEL_LABEL,
  AZURE_FOUNDRY_PARAMETER_COUNT,
  isAzureFoundryModel,
} from "@/lib/model-capabilities"
import { buildRepoMap, renderRepoMapSection, type RepoMap } from "@/lib/repo-map"
import { getContextBudget, packConversationByTier, type ContextBudget } from "@/lib/context-budget"
import { GPU_MODEL_LABEL, GPU_PRIVACY_BADGE, GPU_PROVIDER_KEY } from "@/lib/gpu-metering"
import { runVerificationGate, detectVerificationCommand, MAX_REPAIR_PASSES, type VerificationGateResult } from "@/lib/verification-gate"
import { createTaskCheckpoint, loadTaskCheckpoint, saveTaskCheckpoint, clearTaskCheckpoint, type TaskCheckpoint, type TaskStep, finalizeCheckpoint } from "@/lib/task-state"
import { startTrajectoryRun, appendTrajectoryStep, finalizeTrajectoryRun, estimateTokens as estimateTrajectoryTokens } from "@/lib/trajectory-logger"
import { noMatchError, invalidPatchError, type ToolError } from "@/lib/agent-tools"
import { startStripeCheckout } from "@/lib/stripe-billing"
import { GetStartedGate } from "./get-started-gate"
import { DEFAULT_THINKING_DEPTH, applyThinkingDepthToMessages, normalizeThinkingDepth, thinkingDepthMaxTokens, type ThinkingDepth } from "@/lib/thinking-depth"

// ==========================================
// BESPOKE MINIMALIST SVG ICONS
// ==========================================

const IdeaAILogo = ({ className = "w-6 h-6" }: { className?: string }) => <TuraenLogo className={className} />

const PlusIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M12 5v14M5 12h14" />
  </svg>
)

const ArrowUpIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <line x1="12" x2="12" y1="19" y2="5" />
    <polyline points="5 12 12 5 19 12" />
  </svg>
)

const TerminalIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polyline points="4 17 10 11 4 5" />
    <line x1="12" x2="20" y1="19" y2="19" />
  </svg>
)

type Project = {
  id: string
  name: string
  files: string[]
  time: string
}

type ChatImageAttachment = {
  /** `data:image/...;base64,...` preview/source used by the vision payload. */
  dataUrl: string
  /** Original file name when known, for the thumbnail tooltip/alt text. */
  name?: string
}

type ChatMessage = {
  id: string
  role: string
  content: string
  model?: string
  durationSeconds?: number
  tokensPerSecond?: number
  /** Images attached to this turn; rendered inline and sent as vision parts. */
  attachments?: ChatImageAttachment[]
}

type FeedbackRating = "like" | "unlike"

type ChatSession = {
  id: string
  title: string
  messages: ChatMessage[]
  updatedAt: number
  workspacePath?: string
}

const APPROVAL_MANUAL = "Manual Review"
const APPROVAL_GUARD = "Smart Guard"
const APPROVAL_AUTONOMY = "Full Autonomy"

/** Keep legacy saved values working after the execution modes were renamed. */
function normalizeApprovalMode(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase()
  if (["full auto", "turbo mode", "full autonomy"].includes(normalized)) return APPROVAL_AUTONOMY
  if (["auto-approve file edits", "auto approve file edits", "smart guard", "benim için onayla"].includes(normalized)) return APPROVAL_GUARD
  return APPROVAL_MANUAL
}

let messageIdCounter = 0

function createMessageId() {
  return `message-${Date.now()}-${messageIdCounter++}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Converts a stored chat message into an OpenAI-compatible multimodal message.
 *
 * Text-only turns keep a plain string `content` (unchanged behaviour). Turns
 * with attachments emit a content array so Azure AI Foundry and vision-capable
 * local models receive the actual pixels instead of a Markdown placeholder.
 */
function toModelMessage(message: ChatMessage): { role: string; content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> } {
  const attachments = Array.isArray(message.attachments) ? message.attachments.filter((item) => item?.dataUrl) : []
  if (!attachments.length) return { role: message.role, content: message.content }
  const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> = []
  if (message.content.trim()) parts.push({ type: "text", text: message.content })
  for (const attachment of attachments) parts.push({ type: "image_url", image_url: { url: attachment.dataUrl } })
  return { role: message.role, content: parts }
}

/** Maps a whole conversation into multimodal model messages. */
function toModelMessages(messages: ChatMessage[]) {
  return messages.map(toModelMessage)
}

function normalizeMessages(messages: ChatMessage[]) {
  const seen = new Set<string>()
  const result: ChatMessage[] = []
  for (const message of messages) {
    // Empty assistant turns were written by an older streaming race.
    if (message.role === "assistant" && !String(message.content || "").trim()) continue
    const previous = result[result.length - 1]
    if (
      previous &&
      message.role === "assistant" &&
      previous.role === "assistant" &&
      previous.content === message.content
    ) continue
    const id = message.id && !seen.has(message.id) ? message.id : createMessageId()
    seen.add(id)
    result.push(id === message.id ? message : { ...message, id })
  }
  return result
}

type WorkspaceToolResult = {
  path: string
  content: string
  error?: ToolError
}

type AgentRunResult = {
  text: string
  applied: string[]
  phaseSummaries: string[]
  changes: WorkspaceChange[]
  /** Lightweight, UI-rendered tool activity entries (zero extra LLM tokens). */
  toolActivity: ToolActivityEntry[]
  reply?: ParsedAgentReply
  /** Set when the user asked for file/command actions but the model made no real tool calls. */
  noToolCallsExecuted?: boolean
}

type ToolActivityEntry = {
  type: "read" | "write" | "patch" | "command" | "verify"
  path?: string
  command?: string
  detail?: string
}

type WorkspaceMention = {
  path: string
  isDirectory: boolean
  content?: string
}

const slashCommands = [
  { command: "/fix", description: "Inspect and fix errors in the current workspace", icon: Wrench },
  { command: "/explain", description: "Explain selected files or architecture", icon: FileText },
  { command: "/test", description: "Generate and run unit tests", icon: TestTube2 },
  { command: "/commit", description: "Stage changes and create a Git commit", icon: Check },
  { command: "/pr", description: "Push branch and open a GitHub Pull Request", icon: GitPullRequest },
  { command: "/nightshift", description: "Queue current task into Night Shift", icon: Moon },
  { command: "/clear", description: "Clear current chat session", icon: Eraser },
]

const CHAT_HISTORY_KEY = "ideaai_chat_history"
const CURRENT_CHAT_KEY = "ideaai_current_chat"
const LAST_PROJECT_KEY = "ideaai_last_active_project"

function readStoredJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback
  try {
    const value = localStorage.getItem(key)
    return value ? (JSON.parse(value) as T) : fallback
  } catch {
    return fallback
  }
}

function sessionTitle(messages: ChatMessage[]) {
  const firstUserMessage = messages.find((message) => message.role === "user")
  return firstUserMessage?.content?.trim().slice(0, 48) || "Current conversation"
}

function formatRelativeTimestamp(timestamp: number) {
  const diff = Date.now() - timestamp
  const minutes = Math.floor(diff / 60000)
  if (minutes < 60) return `${Math.max(1, minutes)}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  const months = Math.floor(days / 30)
  return `${months}mo`
}

function makePlan(prompt: string): PlanStep[] {
  const lower = prompt.toLowerCase()
  const steps = [
    "Inspect the selected workspace and identify the files relevant to this request.",
    lower.includes("bug") || lower.includes("fix") ? "Trace the failure and confirm its cause." : "Choose a focused implementation approach.",
    lower.includes("test") || lower.includes("build") ? "Apply the changes and run the requested verification." : "Apply the changes and check the affected code paths.",
  ]
  return steps.map((title, index) => ({ id: `${Date.now()}-${index}`, title, state: index === 0 ? "running" : "pending" }))
}

function updatePlanProgress(steps: PlanStep[], activeIndex: number): PlanStep[] {
  const active = Math.max(0, Math.min(activeIndex, steps.length - 1))
  return steps.map((step, index) => ({
    ...step,
    state: index < active ? "completed" : index === active ? "running" : "pending",
  }))
}

const ATTACHED_FILE_CONTEXT_LIMIT = 4000

// Local models run with a fixed num_ctx. Keep the system prompt, project rules,
// workspace tree and tool output inside a predictable token budget so Ollama
// never answers with a context-length / token overflow error.
const LOCAL_AGENTS_RULES_TOKEN_BUDGET = 1800
const LOCAL_WORKSPACE_TREE_TOKEN_BUDGET = 1400
const LOCAL_USER_INTENT_TOKEN_BUDGET = 400
const LOCAL_TOOL_RESULT_CHAR_LIMIT = 3000
const LOCAL_TOOL_RESULTS_TOTAL_CHARS = 7000
const LOCAL_VERIFICATION_CHAR_LIMIT = 3000

// --- Hard guardrails (model-tier-aware) ---
const MAX_TURNS_PER_RUN_COMPACT = 10
const MAX_TURNS_PER_RUN_CAPABLE = 25
const WALL_CLOCK_TIMEOUT_MS = 180_000
const PER_ACTION_RETRY_CAP = 3

const AMERICAN_ENGLISH_INSTRUCTION = "Always respond in clear, concise American English unless the user explicitly requests another language."

function extractPrecisionWindow(content: string, intent: string, maxChars = 3500) {
  const source = String(content || "")
  if (source.length <= maxChars) return source
  const lines = source.split(/\r?\n/)
  const keywords = intent.toLowerCase().split(/[^a-z0-9_$-]+/).filter((token) => token.length >= 3).slice(0, 12)
  const anchors = lines.map((line, index) => {
    const lower = line.toLowerCase()
    const score = (keywords.filter((keyword) => lower.includes(keyword)).length * 3) + (/^(import|export|function|class|const|let|type|interface)\b/.test(line.trim()) ? 1 : 0)
    return { index, score }
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 8)
  const selected = new Set<number>()
  anchors.forEach(({ index }) => { for (let cursor = Math.max(0, index - 5); cursor <= Math.min(lines.length - 1, index + 8); cursor++) selected.add(cursor) })
  const focused = [...selected].sort((a, b) => a - b).map((index) => `${String(index + 1).padStart(4, " ")} | ${lines[index]}`).join("\n")
  return (focused || lines.slice(0, 70).map((line, index) => `${String(index + 1).padStart(4, " ")} | ${line}`).join("\n")).slice(0, maxChars)
}

function extractUserIntent(content: string) {
  return content
    .replace(/\[Workspace file:[^\]]+\][\s\S]*?(?=\n\[Workspace file:|$)/gi, "")
    .replace(/\[Attached file:[^\]]+\]/gi, "")
    .trim()
}

function focusAttachedFileContext(content: string, userIntent: string) {
  return content.replace(
    /\[Workspace file:\s*([^\]]+)\]([\s\S]*?)(?=\n\[Workspace file:|$)/gi,
    (_match, filePath: string, rawFile: string) => {
      const fileContent = rawFile.trim()
      const lines = fileContent.split(/\r?\n/)
      if (fileContent.length <= ATTACHED_FILE_CONTEXT_LIMIT && lines.length <= 250) {
        return `[Workspace file: ${filePath}]\n${fileContent}`
      }

      const queryTokens = userIntent
        .toLowerCase()
        .split(/[^a-z0-9_$-]+/i)
        .filter((token) => token.length >= 3)
      const isKeyLine = (line: string) =>
        /^\s*(import|export|from|const|let|var|type|interface|class|function|async function)\b/.test(line) ||
        /use(State|Reducer|Effect|Memo|Callback)|set[A-Z]\w*|reducer|initial(State|Data)|config|schema/i.test(line)
      const isRelevant = (line: string) => {
        const normalized = line.toLowerCase()
        return queryTokens.some((token) => normalized.includes(token))
      }

      const selected = new Set<number>()
      lines.forEach((line, index) => {
        if (isKeyLine(line) || isRelevant(line)) {
          for (let offset = -2; offset <= 2; offset += 1) {
            const target = index + offset
            if (target >= 0 && target < lines.length) selected.add(target)
          }
        }
      })

      const focusedLines = Array.from(selected)
        .sort((a, b) => a - b)
        .map((index) => `${index + 1}: ${lines[index]}`)
      let focused = focusedLines.join("\n")
      if (!focused) focused = lines.slice(0, 80).map((line, index) => `${index + 1}: ${line}`).join("\n")
      if (focused.length > ATTACHED_FILE_CONTEXT_LIMIT) {
        focused = `${focused.slice(0, ATTACHED_FILE_CONTEXT_LIMIT - 80)}\n… [context truncated]`
      }

      return `[Workspace file: ${filePath}]\n[Focused context from ${lines.length} lines; matching sections, imports, and state retained]\n${focused}`
    }
  )
}

function compactWorkspaceTree(entries: WorkspaceEntry[]) {
  return entries
    .filter((entry) => entry.path.split(/[\\/]/).length <= 3)
    .slice(0, 180)
    .map((entry) => `${entry.isDirectory ? "[DIR] " : "[FILE] "}${entry.path}`)
    .join("\n")
}

function shouldUseLocalFastPath(messages: ChatMessage[]) {
  const latest = [...messages].reverse().find((message) => message.role === "user")
  if (!latest) return false
  const intent = extractUserIntent(latest.content).trim()
  if (!intent || intent.length > 220) return false
  if (/@[^\s]+|(?:^|\s)\/\w+/.test(latest.content)) return false
  return !/\b(fix|edit|modify|change|create|write|delete|refactor|implement|debug|test|run|build|commit|pull request|file|code|repository|workspace|function|component|bug|error)\b/i.test(intent)
}

export function IdeaAIInterfaceMac() {
  const [hasHydrated, setHasHydrated] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProject, setSelectedProject] = useState<string | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [userName, setUserName] = useState<string | null>(null)
  /** True once Firebase reports a real (non-anonymous) signed-in user. */
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  /** True once the initial auth state is still resolving. */
  const [authLoading, setAuthLoading] = useState(true)
  /** Why the auth gate was opened (e.g. "run an AI task", "pay an invoice"). */
  const [authGateReason, setAuthGateReason] = useState<string | null>(null)
  /** Thinking depth passed with every request (None / Low / Medium / High). */
  const [thinkingDepth, setThinkingDepth] = useState<ThinkingDepth>(DEFAULT_THINKING_DEPTH)

  const [selectedModel, setSelectedModel] = useState("qwen2.5-coder:3b")
  const [installedLocalModels, setInstalledLocalModels] = useState<InstalledOllamaModel[]>([])

  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState("general")
  const [skillsModalOpen, setSkillsModalOpen] = useState(false)
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [upgradeReason, setUpgradeReason] = useState<string | null>(null)
  const [plan, setPlan] = useState<PlanState>({ tier: "free", devPreview: false })
  const [lastTelemetry, setLastTelemetry] = useState<{ seconds: number; tokPerSecond: number; hardware: string } | null>(null)
  const [startingOllama, setStartingOllama] = useState(false)
  const [upgradeSuccess, setUpgradeSuccess] = useState(false)
  const [activeBrand, setActiveBrand] = useState("Turaen")
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null)
  const [approvalMenuOpen, setApprovalMenuOpen] = useState(false)
  const [approvalMode, setApprovalMode] = useState(APPROVAL_MANUAL)
  const [feedbackByMessage, setFeedbackByMessage] = useState<Record<string, FeedbackRating>>({})
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [preFlightRisk, setPreFlightRisk] = useState<PromptReadiness | null>(null)
  const [preFlightPrompt, setPreFlightPrompt] = useState<string | null>(null)
  const [trajectoryRunId, setTrajectoryRunId] = useState<string | null>(null)
  const [taskCheckpoint, setTaskCheckpointState] = useState<TaskCheckpoint | null>(null)
  const [verdict, setVerdict] = useState<"passed" | "failed" | "blocked" | null>(null)
  const [installingOllama, setInstallingOllama] = useState(false)
  /** Pro Plan GPU quota + 2x-markup metered usage ledger for the Cloud GPU model. */
  const [gpuUsage, setGpuUsage] = useState<{
    remainingQuota: number | null
    remainingCredits: number
    usagePercent: number
    lastBilledAmount: number
    lastActiveSeconds: number
    /** Current draft (un-issued) invoice amount, in USD. */
    draftAmountUsd: number
    /** Earliest unpaid invoice, when a bill is due or overdue. */
    dueInvoice: { invoiceId: string; amountUsd: number; dueDate: string; status: "draft" | "open" | "paid" | "overdue" } | null
    /** True when Cloud GPU is paused because an invoice is overdue. */
    locked: boolean
    /** Served model reported by the self-hosted GPU (provenance). */
    servedModel: string | null
    /** Rented GPU type reported by the self-hosted GPU (provenance). */
    gpuType: string | null
    /** True when a self-hosted GPU endpoint is configured on the server. */
    configured: boolean
  }>({
    remainingQuota: null,
    remainingCredits: 0,
    usagePercent: 0,
    lastBilledAmount: 0,
    lastActiveSeconds: 0,
    draftAmountUsd: 0,
    dueInvoice: null,
    locked: false,
    servedModel: null,
    gpuType: null,
    configured: false,
  })
  const [gpuWaking, setGpuWaking] = useState(false)
  const [gpuPaying, setGpuPaying] = useState(false)
  const [gpuScaling, setGpuScaling] = useState(false)
  const [gpuBillingNotice, setGpuBillingNotice] = useState<string | null>(null)

  const [nightShiftOpen, setNightShiftOpen] = useState(false)
  const [terminalVisible, setTerminalVisible] = useState(false)
  const [terminalShell, setTerminalShell] = useState("PowerShell")
  const [terminalFontSize, setTerminalFontSize] = useState(13)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<"plan" | "changes">("plan")
  const [planSteps, setPlanSteps] = useState<PlanStep[]>([])
  const [workspaceChanges, setWorkspaceChanges] = useState<WorkspaceChange[]>([])
  const [pendingApproval, setPendingApproval] = useState<{ title: string; detail: string } | null>(null)
  const approvalResolverRef = useRef<((approved: boolean) => void) | null>(null)
  const [provider, setProvider] = useState("Local (Ollama)")
  const [gitBranch, setGitBranch] = useState("main")
  const [gitStatus, setGitStatus] = useState<any>(null)
  const [gitPullRequestUrl, setGitPullRequestUrl] = useState<string | null>(null)
  const [pastedImages, setPastedImages] = useState<ChatImageAttachment[]>([])
  const [attachedFiles, setAttachedFiles] = useState<string[]>([])
  const [workspaceMentions, setWorkspaceMentions] = useState<WorkspaceMention[]>([])
  const [workspaceEntries, setWorkspaceEntries] = useState<WorkspaceMention[]>([])
  const [mentionMode, setMentionMode] = useState<"mention" | "command" | null>(null)
  const [mentionQuery, setMentionQuery] = useState("")
  const [mentionIndex, setMentionIndex] = useState(0)
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [draftProjectName, setDraftProjectName] = useState("")
  const [draftProjectFolders, setDraftProjectFolders] = useState<string[]>([])

  const folderInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const chatViewportRef = useRef<HTMLDivElement>(null)
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({})

  const [localInput, setLocalInput] = useState("")
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([])
  const [activeChatId, setActiveChatId] = useState("")
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [status, setStatus] = useState<"ready" | "submitted" | "streaming" | "error">("ready")
  const [thinkingSeconds, setThinkingSeconds] = useState(0)
  const [error, setError] = useState<Error | null>(null)

  const abortControllerRef = useRef<AbortController | null>(null)
  const thinkingStartedAtRef = useRef<number | null>(null)
  const localStreamBufferRef = useRef("")
  const localStreamFrameRef = useRef<number | null>(null)
  const localStreamMessageIdRef = useRef<string | null>(null)
  const localStreamClosedRef = useRef(true)
  const activeRunIdRef = useRef(0)
  const inactivityTimerRef = useRef<number | null>(null)
  const hardTurnTimerRef = useRef<number | null>(null)
  const newlineRunRef = useRef(0)
  const lastScrolledMessageIdRef = useRef<string | null>(null)
  const prevStatusRef = useRef<"ready" | "submitted" | "streaming" | "error">("ready")
  const activeProject = projects.find((project) => project.name === selectedProject)
  const workspaceRoot = activeProject?.files[0] || ""

  useEffect(() => {
    setApprovalMode(normalizeApprovalMode(localStorage.getItem("ideaai_approval")))
  }, [])

  useEffect(() => {
    if (!workspaceRoot) { setActiveBrand(selectedProject || "Turaen"); return }
    const folder = workspaceRoot.split(/[\\/]/).filter(Boolean).pop()
    setActiveBrand(folder || selectedProject || "Turaen")
  }, [workspaceRoot, selectedProject])

  useEffect(() => {
    const viewport = chatViewportRef.current
    if (!viewport || messages.length === 0) return
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
      if (visible) setActiveTurnId(visible.target.getAttribute("data-turn-id"))
    }, { root: viewport, threshold: [0.25, 0.6, 0.9] })
    Object.values(messageRefs.current).forEach((node) => { if (node) observer.observe(node) })
    return () => observer.disconnect()
  }, [messages.length])

  const requestUpgrade = useCallback((reason: string) => {
    // Guest gate: purchasing a plan requires an authenticated account.
    if (!isAuthenticated && !plan.localEntitlement) {
      setAuthGateReason("upgrade to a paid plan")
      return
    }
    // Local development already has the highest tier with unlimited quotas.
    if (hasUnlimitedQuota(plan)) return
    setUpgradeReason(`Upgrade to ${nextPlanName(plan)}: ${reason}`)
  }, [plan, isAuthenticated])
  const updatePlan = useCallback((next: PlanState) => setPlan(next), [])

  /**
   * Opens the Get Started (Log In / Sign Up) gate for guest users. Returns true
   * when the caller should STOP and wait for authentication; false when the user
   * is already signed in (or the local-dev entitlement bypasses gating).
   */
  const requireAuth = useCallback((reason: string): boolean => {
    if (isAuthenticated || plan.localEntitlement) return false
    setAuthGateReason(reason)
    return true
  }, [isAuthenticated, plan.localEntitlement])

  /** Dismisses the gate and lets the user continue as a guest for this session. */
  const continueAsGuest = useCallback(() => {
    setAuthGateReason(null)
  }, [])

  /** Marks the session authenticated after a successful gate sign-in. */
  const handleGateAuthenticated = useCallback((user: unknown) => {
    const account = user as { email?: string | null; displayName?: string | null }
    setUserEmail(account.email ?? null)
    setUserName(account.displayName || account.email?.split("@")[0] || "User")
    setIsAuthenticated(true)
    setAuthGateReason(null)
  }, [])

  useEffect(() => {
    let isMounted = true
    void getPlanState().then((state) => {
      if (isMounted) setPlan(state)
    })
    return () => { isMounted = false }
  }, [])
  useEffect(() => {
    let isMounted = true
    const params = new URLSearchParams(window.location.search)
    if (params.get("upgrade") !== "success" || !params.get("session_id")) return
    void fetch(`/api/billing/confirm?session_id=${encodeURIComponent(params.get("session_id") || "")}`, { cache: "no-store" })
      .then((response) => response.json())
      .then(async (result) => {
        if (!result?.success) throw new Error(result?.error || "Payment confirmation failed.")
        const next = await savePlanState({ tier: "pro", devPreview: false })
        if (isMounted) {
          setPlan(next)
          setUpgradeSuccess(true)
        }
        window.history.replaceState({}, "", window.location.pathname)
      })
      .catch((confirmationError) => {
        if (isMounted) setError(new Error(confirmationError instanceof Error ? confirmationError.message : "Payment confirmation failed."))
      })
    return () => { isMounted = false }
  }, [])
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setCommandPaletteOpen(true) }
    }
    window.addEventListener("keydown", handleShortcut)
    return () => window.removeEventListener("keydown", handleShortcut)
  }, [])

  // --- Automatic local open-source model discovery ---
  const isMountedRef = useRef(true)
  useEffect(() => {
    isMountedRef.current = true
    return () => { isMountedRef.current = false }
  }, [])

  const scanLocalModels = useCallback(() => {
    if (!localModelsBridge.available()) return
    void localModelsBridge.list().then((result) => {
      if (!isMountedRef.current) return
      if (result?.success && Array.isArray(result.models)) {
        setInstalledLocalModels(result.models)
        if (result.models.length > 0 && provider === "Local (Ollama)") {
          const match = result.models.find((m: InstalledOllamaModel) => m.name === selectedModel)
          if (!match) {
            setSelectedModel(result.models[0].name)
          }
        }
      }
    })
  }, [provider, selectedModel])

  useEffect(() => {
    scanLocalModels()
  }, [scanLocalModels])

  const selectLocalModel = (modelName: string) => {
    if (requiresProForModel("Local (Ollama)", modelName, plan)) { requestUpgrade("Models above 3B parameters are a Pro feature."); return }
    setProvider("Local (Ollama)")
    setSelectedModel(modelName)
    setIsSettingsOpen(false)
    scanLocalModels()
  }

  const startOllama = async () => {
    setStartingOllama(true)
    const result = await localModelsBridge.ensureOllamaReady()
    setStartingOllama(false)
    if (result?.success) { setError(null); setStatus("ready"); scanLocalModels() }
    else setError(new Error(result?.error || "Could not start Ollama."))
  }

  const browseOllama = async () => {
    const result = await localModelsBridge.browseOllamaBinary()
    if (result?.success) { setError(null); setStatus("ready"); scanLocalModels() }
    else if (!result?.canceled) setError(new Error(result?.error || "Could not select the Ollama executable."))
  }

  const installOllama = async () => {
    setInstallingOllama(true)
    const result = await localModelsBridge.installOllama()
    setInstallingOllama(false)
    if (result?.success) { setError(null); setStatus("ready"); scanLocalModels() }
    else setError(new Error(result?.error || "Could not install Ollama."))
  }

  const retryOllama = () => { setError(null); setStatus("ready") }
  const pullOllamaModel = async () => {
    const result = await localModelsBridge.pull(selectedModel)
    if (result?.success) { setError(null); setStatus("ready"); scanLocalModels() }
    else setError(new Error(result?.error || `Could not pull ${selectedModel}.`))
  }

  const revertWorkspaceChange = async (change: WorkspaceChange) => {
    if (!workspaceRoot) return
    const result =
      change.before === null
        ? await AgentBridge.deleteFileInWorkspace(workspaceRoot, change.path)
        : await AgentBridge.writeFileInWorkspace(workspaceRoot, change.path, change.before)
    if (result.success) setWorkspaceChanges((current) => current.filter((item) => item.path !== change.path))
  }

  const acceptWorkspaceChange = (filePath: string) =>
    setWorkspaceChanges((current) => current.filter((item) => item.path !== filePath))

  const applyCodeToFile = async (code: string) => {
    const target = workspaceMentions[0]?.path || workspaceEntries.find((entry) => !entry.isDirectory)?.path
    if (!workspaceRoot || !target) { setLocalInput((current) => `${current}${current ? "\n\n" : ""}${code}`); textareaRef.current?.focus(); return }
    const result = await AgentBridge.writeFileInWorkspace(workspaceRoot, target, code)
    if (result.success) setWorkspaceChanges((current) => [...current, { path: target, before: null, after: code, additions: code.split(/\r?\n/).length, deletions: 0 }])
  }

  const requestApproval = (title: string, detail: string) =>
    new Promise<boolean>((resolve) => {
      approvalResolverRef.current = resolve
      setPendingApproval({ title, detail })
      setInspectorOpen(true)
    })

  const resolveApproval = (approved: boolean) => {
    approvalResolverRef.current?.(approved)
    approvalResolverRef.current = null
    setPendingApproval(null)
  }

  const setExecutionMode = (mode: string) => {
    const normalized = normalizeApprovalMode(mode)
    setApprovalMode(normalized)
    localStorage.setItem("ideaai_approval", normalized)
    setApprovalMenuOpen(false)
  }

  const needsApproval = (kind: "file" | "command", detail: string) => {
    if (approvalMode === APPROVAL_AUTONOMY) return false
    if (approvalMode === APPROVAL_MANUAL) return true
    if (kind === "file") return false
    return /\b(rm|rmdir|del|erase|format|shutdown|restart|sudo|chmod|chown|git\s+(reset|clean|push|force))\b/i.test(detail)
  }

  const readImageAttachment = (file: File, onReady: (attachment: ChatImageAttachment) => void) => {
    const reader = new FileReader()
    reader.onload = () => {
      const image = new Image()
      image.onload = () => {
        const scale = Math.min(1, 1280 / Math.max(image.width, image.height))
        const canvas = document.createElement("canvas")
        canvas.width = Math.max(1, Math.round(image.width * scale))
        canvas.height = Math.max(1, Math.round(image.height * scale))
        canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height)
        onReady({ dataUrl: canvas.toDataURL("image/jpeg", 0.72), name: file.name })
      }
      image.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  }

  const handleImagePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const images = Array.from(event.clipboardData.items)
      .filter((item) => item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    if (!images.length) return
    event.preventDefault()
    images.forEach((file) => readImageAttachment(file, (attachment) => {
      setPastedImages((previous) => [...previous, attachment])
    }))
  }

  const handleAttachmentChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    Array.from(event.target.files || []).forEach((file) => {
      if (!file.type.startsWith("image/")) {
        if (!canAttachFiles(workspaceMentions.length + attachedFiles.length + 1, plan)) { requestUpgrade("Free plans can attach up to 2 files per prompt."); return }
        setAttachedFiles((previous) => [...previous, file.name])
        return
      }
      readImageAttachment(file, (attachment) => {
        setPastedImages((previous) => [...previous, attachment])
      })
    })
    event.target.value = ""
  }

  /** Handles screenshots/photos dropped onto the composer. */
  const handleComposerDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const files = Array.from(event.dataTransfer?.files || []).filter((file) => file.type.startsWith("image/"))
    if (!files.length) return
    event.preventDefault()
    files.forEach((file) => readImageAttachment(file, (attachment) => {
      setPastedImages((previous) => [...previous, attachment])
    }))
  }

  const runAgentWithTools = async (
    workspaceRoot: string,
    initialMessages: ChatMessage[],
    requestModel: (conversation: any[]) => Promise<AgentModelReply>,
    contextWindowTokens: number = LOCAL_OLLAMA_NUM_CTX
  ): Promise<AgentRunResult> => {
    const workspace = await AgentBridge.inspectWorkspace(workspaceRoot)
    if (!workspace.success) throw new Error(workspace.error || "Workspace could not be inspected")
    setPlanSteps((current) => updatePlanProgress(current, 0))

    const entries = Array.isArray(workspace.content) ? workspace.content as WorkspaceEntry[] : []
    const agentsRules = await AgentBridge.readFileInWorkspace(workspaceRoot, "AGENTS.md")
    const fallbackAgents = agentsRules.success ? agentsRules : await AgentBridge.readFile("AGENTS.md")
    const tree = compactWorkspaceTree(entries)
    const latestUserMessage = [...initialMessages].reverse().find((message) => message.role === "user")
    const userIntent = latestUserMessage ? extractUserIntent(latestUserMessage.content) : ""
    const modelCapability = getModelCapabilityProfile(selectedModel)
    const contextBudget = getContextBudget(modelCapability)
    const maxTurns = modelCapability.tier === "compact-8b" ? MAX_TURNS_PER_RUN_COMPACT : MAX_TURNS_PER_RUN_CAPABLE

    // --- Repository map (compact, injected at session start) ---
    const keyFiles = entries
      .filter((e) => !e.isDirectory && /\.(ts|tsx|js|jsx|json|md)$/i.test(e.path))
      .slice(0, 12)
    const contents: Record<string, string> = {}
    for (const f of keyFiles) {
      const read = await AgentBridge.readFileInWorkspace(workspaceRoot, f.path)
      if (read.success) contents[f.path] = String(read.content || "")
    }
    const repoMap = buildRepoMap(entries, contents, [])
    const repoMapSection = renderRepoMapSection(repoMap)

    // --- Trajectory logging + task checkpoint ---
    const runId = `run-${Date.now()}`
    setTrajectoryRunId(runId)
    startTrajectoryRun(runId, workspaceRoot, userIntent, selectedModel, modelCapability.tier)
    const existingCheckpoint = loadTaskCheckpoint()
    const taskSteps: TaskStep[] = (existingCheckpoint?.steps || []).map((s) => ({ ...s, status: "pending", attempts: 0 }))
    const checkpoint = createTaskCheckpoint(
      workspaceRoot,
      selectedModel,
      modelCapability.tier,
      userIntent,
      taskSteps,
      "npx tsc --noEmit --pretty false",
    )
    setTaskCheckpointState(checkpoint)
    saveTaskCheckpoint(checkpoint)
    const preparedMessages = initialMessages.map((message) =>
      message.role === "user"
        ? { ...message, content: focusAttachedFileContext(message.content, userIntent) }
        : message
    )
    const isCompact = modelCapability.tier === "compact-8b"

    const tierRule = isCompact
      ? "SEQUENTIAL SINGLE-FILE: ONE file change per turn. Verify once at end with `npx tsc --noEmit`. Never pack multiple files."
      : "MULTI-FILE: Coordinate changes across multiple files, verifying each with `npx tsc --noEmit`."

    const compactRules = `RULES (compact-8b):
1. <read_file path="..." startLine="1" endLine="80" /> before editing an existing file.
2. Emit ONE <write_file> or <patch_file> per turn, then wait for result.
3. Verify with <run_command>npx tsc --noEmit --pretty false</run_command> after editing.
4. Never run git commit. Never claim a file changed without <write_file> or <patch_file>.`

    const capableRules = `STRICT RULES:
1. GROUNDED FIRST — Never guess paths/symbols/props. <read_file> before modifying.
2. NEW TYPES EXPLICIT — Define all fields of new types (e.g. VerificationSummary) inline, re-read before referencing elsewhere.
3. ${tierRule}
4. BE CONCRETE — Exact file paths, exported names, props. Clean light mode, hairline borders, no unrequested \`dark:\` classes.
5. SELF-CHECK — Confirm every import matches its type, every prop/state behavior implemented, \`npx tsc --noEmit\` passes with 0 errors.
6. VERIFICATION GATE — After file changes, run \`npx tsc --noEmit --pretty false\`. If it fails, read errors, repair, re-verify. Max ${MAX_REPAIR_PASSES} repair passes. TASK_BLOCKED if still failing.`

    const systemPrompt = {
      role: "system",
      content: `You are Turaen, an autonomous coding agent acting directly on the user's real workspace on disk.
WORKSPACE ROOT: ${workspaceRoot}
${AMERICAN_ENGLISH_INSTRUCTION}
PROJECT BRAND: ${activeBrand}
HARD RULES:
- ACTION OVER CHAT — When asked to create, edit, refactor, or fix files, always modify the real files with the file tools. Never paste file contents, code blocks, or fake [MODIFY]/[NEW] summaries into chat.
- ZERO FAKE OUTPUT — Never simulate or guess command output, file contents, or tool results. Call the tool and wait for the real result.
- MINIMALIST COMMUNICATION — Reply in the user's language with calm, concise, direct updates: 1-2 short sentences before tool calls, then a brief factual summary of the files actually changed. Never repeat yourself.
${isCompact ? compactRules : capableRules}

${repoMapSection}

USER INTENT:
${truncateLocalText(userIntent || "Follow the user's latest request exactly.", LOCAL_USER_INTENT_TOKEN_BUDGET)}

MODEL: ${modelCapability.label} (${modelCapability.tier}). Max files/turn: ${modelCapability.maxFilesPerStep}. Max turns: ${maxTurns}. Instruction style: ${modelCapability.instructionStyle}.

Available tools. When native function calling is available, call the tools by name (read_file, write_file, edit_file, list_files, run_command) with JSON arguments. Otherwise emit the equivalent XML tags below with raw newlines (no JSON-escaped \\n loops):
<read_file path="relative/path" startLine="1" endLine="80" /> — windowed read by line numbers.
<write_file path="relative/path">complete contents</write_file> — create or replace a file.
<patch_file path="relative/path"><<<<<<< SEARCH
exact old text
=======
replacement text
>>>>>>> REPLACE</patch_file> — targeted edit (alias: <edit_file>). SEARCH must match exactly.
<run_command timeoutMs="30000">command</run_command> — terminal command.

Rules:
- Never invent file contents or output. <read_file> before editing existing files.
- Do not claim a file was changed unless you emitted <write_file> or <patch_file>.
- If SEARCH text does not match exactly, <read_file> the focused window and retry with exact text.

WORKSPACE TREE:
${truncateLocalText(tree, LOCAL_WORKSPACE_TREE_TOKEN_BUDGET)}`,
    }

    // Convert stored turns into multimodal messages here so attached images reach
// every transport (Foundry, local Ollama, /api/chat) instead of being flattened
// to text. Text-only turns keep a plain string content and are unaffected.
    let conversation: any[] = [systemPrompt, ...toModelMessages(initialMessages)]
    let finalText = ""
    let lastReply: ParsedAgentReply | null = null
    const applied: string[] = []
    const phaseLog: string[] = []
    const changes: WorkspaceChange[] = []
    const toolActivity: ToolActivityEntry[] = []
    const executedCommands: string[] = []
    const actionAttempts = new Map<string, number>()
    const hardStartTime = Date.now()
    let turnsRemaining = maxTurns
    let verificationResult: VerificationGateResult | null = null
    const cleanTerminalText = (raw: string) => {
      const stripped = raw
        .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
        .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
        .replace(/\r/g, "")
      const lines = stripped.split("\n").filter((line) => {
        const trimmed = line.trim()
        if (!trimmed) return false
        if (/^Microsoft Windows \[Version /i.test(trimmed)) return false
        if (/^\(c\) Microsoft Corporation\./i.test(trimmed)) return false
        if (/^[A-Z]:\\[^>]*>/.test(trimmed)) return false
        if (/__IDEAAI_COMMAND_DONE:/.test(trimmed)) return false
        return true
      })
      return lines.join("\n").trim()
    }
    const formatVerificationBlock = (command: string, result: any) => {
      const exitCode = result?.exitCode ?? result?.code ?? (result?.success ? "0" : "1")
      const rawStdout = cleanTerminalText(String(result?.stdout ?? result?.output ?? result?.content ?? result?.text ?? ""))
      const rawStderr = cleanTerminalText(String(result?.stderr ?? result?.error ?? result?.message ?? ""))
      const dataText = typeof result?.data === "string" ? cleanTerminalText(result.data) : ""
      const parts = [`Exit code: ${exitCode}`]
      if (rawStdout) parts.push(`stdout:\n${rawStdout.slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}`)
      if (rawStderr && rawStderr !== rawStdout) parts.push(`stderr:\n${rawStderr.slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}`)
      if (dataText && dataText !== rawStdout && dataText !== rawStderr) parts.push(`output:\n${dataText.slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}`)
      if (!rawStdout && !rawStderr && !dataText && String(exitCode) === "0") {
        parts.push("No TypeScript errors found.")
      }
      return `Verification (\`${command}\`):\n${parts.map((part) => `> ${part.replace(/\n/g, "\n> ")}`).join("\n")}`
    }
    let verificationResults: WorkspaceToolResult[] = []
    const writeAgentFile = async (relativePath: string, content: string) => {
      resetInactivityTimer(activeRunIdRef.current)
      const normalizedPath = relativePath.replace(/^\/?workspace\/+/i, "").replace(/^\/+/, "")
      const previous = await AgentBridge.readFileInWorkspace(workspaceRoot, normalizedPath)
      const before = previous.success ? String(previous.content || "") : null
      if (needsApproval("file", normalizedPath) && !(await requestApproval("Approve file change", normalizedPath))) {
        applied.push(`[SKIPPED] ${normalizedPath} — approval declined`)
        phaseLog.push(`Skipped ${normalizedPath} — approval declined`)
        toolActivity.push({ type: "write", path: normalizedPath, detail: "skipped" })
        return
      }
      const t0 = Date.now()
      const result = await AgentBridge.writeFileInWorkspace(workspaceRoot, normalizedPath, content)
      const latency = Date.now() - t0
      if (!result.success) throw new Error(result.error || `Could not write ${normalizedPath}`)
      setPlanSteps((current) => updatePlanProgress(current, current.length - 1))
      const oldLines = before?.split("\n") || []
      const newLines = content.split("\n")
      const change = {
        path: normalizedPath,
        before,
        after: content,
        additions: newLines.filter((line) => !oldLines.includes(line)).length,
        deletions: oldLines.filter((line) => !newLines.includes(line)).length,
      }
      changes.push(change)
      setWorkspaceChanges((current) => [change, ...current.filter((item) => item.path !== normalizedPath)])
      setInspectorOpen(true)
      setInspectorTab("changes")
      applied.push(`[WRITE] ${relativePath}`)
      phaseLog.push(`Updated ${relativePath}`)
      toolActivity.push({ type: "write", path: normalizedPath })
      actionAttempts.set(normalizedPath, 0)
      appendTrajectoryStep({
        modelName: selectedModel,
        modelTier: modelCapability.tier,
        tool: "write_file",
        toolInput: { path: normalizedPath },
        toolOutput: { success: true, additions: change.additions, deletions: change.deletions },
        latencyMs: latency,
        tokenEstimate: { input: estimateTrajectoryTokens(content), output: 0 },
        verificationExitCode: null,
        ok: true,
      })
      resetInactivityTimer(activeRunIdRef.current)
    }

/** Handles the `list_files` and `run_command` native tools. */
    const executeNativeSideTool = async (
      call: NonNullable<AgentModelReply["toolCalls"]>[number],
      args: Record<string, unknown>,
      relativePath: string,
    ): Promise<{ result: WorkspaceToolResult; touchedFiles: boolean }> => {
      if (call.name === "list_files") {
        const targetRoot = relativePath ? `${workspaceRoot}${/[\\/]$/.test(workspaceRoot) ? "" : "\\"}${relativePath}` : workspaceRoot
        const listing = await AgentBridge.listDir(targetRoot)
        const listingText = Array.isArray(listing.files)
          ? listing.files.map((entry: any) => `${entry.isDirectory ? "dir " : "file"} ${entry.name}`).join("\n")
          : `ERROR: ${listing.error}`
        return { result: { path: `list: ${relativePath || "."}`, content: listingText }, touchedFiles: false }
      }
      const command = typeof args.command === "string" ? args.command : ""
      if (!command) return { result: { path: "command: (empty)", content: "ERROR: run_command requires a command." }, touchedFiles: false }
      const key = `cmd:${command}`
      const attempt = actionAttempts.get(key) || 0
      if (attempt >= PER_ACTION_RETRY_CAP) {
        return { result: { path: `command: ${command}`, content: `SKIPPED: command \`${command}\` exceeded retry cap (${PER_ACTION_RETRY_CAP}).` }, touchedFiles: false }
      }
      if (needsApproval("command", command) && !(await requestApproval("Approve terminal command", command))) {
        toolActivity.push({ type: "command", command, detail: "declined" })
        return { result: { path: `command: ${command}`, content: "Not run: approval declined." }, touchedFiles: false }
      }
      executedCommands.push(command)
      resetInactivityTimer(activeRunIdRef.current)
      const commandResult = await AgentBridge.runCommandInWorkspace(workspaceRoot, command)
      resetInactivityTimer(activeRunIdRef.current)
      const ok = commandResult.success
      actionAttempts.set(key, ok ? 0 : attempt + 1)
      setPlanSteps((current) => updatePlanProgress(current, current.length - 1))
      applied.push(`[COMMAND] ${command}`)
      phaseLog.push(`Ran ${command}`)
      toolActivity.push({ type: "command", command })
      appendTrajectoryStep({ modelName: selectedModel, modelTier: modelCapability.tier, tool: "run_command", toolInput: { command }, toolOutput: { success: ok, exitCode: ok ? 0 : 1, stdout: commandResult.stdout, stderr: commandResult.stderr }, latencyMs: 0, tokenEstimate: { input: 0, output: estimateTrajectoryTokens(String(commandResult.stdout || "")) }, verificationExitCode: ok ? 0 : 1, ok, error: ok ? undefined : commandResult.error })
      return { result: { path: `command: ${command}`, content: `exit=${ok ? "0" : "1"}\nstdout:\n${String(commandResult.stdout || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}\nstderr:\n${String(commandResult.stderr || commandResult.error || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}` }, touchedFiles: false }
    }
/**
     * Executes the real native tool calls a cloud model requested against the
     * active workspace. Returns the tool_result payloads plus whether any file
     * was written/edited (which triggers the verification gate).
     */
    const executeNativeToolCalls = async (
      calls: NonNullable<AgentModelReply["toolCalls"]>,
    ): Promise<{ results: WorkspaceToolResult[]; touchedFiles: boolean }> => {
      const results: WorkspaceToolResult[] = []
      let touchedFiles = false
      for (const call of calls) {
        const args = (call.args || {}) as Record<string, unknown>
        const rawPath = typeof args.path === "string" ? args.path : ""
        const relativePath = rawPath.replace(/^\/?workspace\/+/i, "").replace(/^\/+/, "").trim()
        if (call.name === "read_file") {
          const startLine = typeof args.startLine === "number" ? args.startLine : undefined
          const endLine = typeof args.endLine === "number" ? args.endLine : undefined
          const result = await AgentBridge.readFileInWorkspace(workspaceRoot, relativePath)
          let content = result.success ? String(result.content || "") : `ERROR: ${result.error}`
          if (result.success && (startLine !== undefined || endLine !== undefined)) {
            const lines = content.split(/\r?\n/)
            const s = Math.max(1, startLine || 1)
            const e = Math.min(lines.length, endLine !== undefined ? endLine : lines.length)
            content = lines.slice(s - 1, e).map((line, i) => `${s + i}: ${line}`).join("\n")
          }
          results.push({ path: relativePath, content })
          toolActivity.push({ type: "read", path: relativePath })
          appendTrajectoryStep({ modelName: selectedModel, modelTier: modelCapability.tier, tool: "read_file", toolInput: { path: relativePath, startLine, endLine }, toolOutput: { success: result.success }, latencyMs: 0, tokenEstimate: { input: 0, output: estimateTrajectoryTokens(content) }, verificationExitCode: null, ok: result.success, error: result.success ? undefined : result.error })
        } else if (call.name === "write_file") {
          const content = typeof args.content === "string" ? args.content : ""
          await writeAgentFile(relativePath, content)
          touchedFiles = true
          results.push({ path: relativePath, content: `Wrote ${relativePath} (${content.split(/\r?\n/).length} lines).` })
        } else if (call.name === "edit_file") {
          const search = typeof args.search === "string" ? args.search : ""
          const replace = typeof args.replace === "string" ? args.replace : ""
          const key = `edit:${relativePath}`
          const attempt = actionAttempts.get(key) || 0
          if (attempt >= PER_ACTION_RETRY_CAP) {
            results.push({ path: `edit: ${relativePath}`, content: `SKIPPED: edit ${relativePath} exceeded retry cap (${PER_ACTION_RETRY_CAP}).` })
            continue
          }
          const previous = await AgentBridge.readFileInWorkspace(workspaceRoot, relativePath)
          const before = previous.success ? String(previous.content || "") : ""
          if (!search || !before.includes(search)) {
            actionAttempts.set(key, attempt + 1)
            const err = noMatchError(relativePath, search, before, attempt + 1)
            results.push({ path: `edit: ${relativePath}`, content: `${err.message}\n${err.hint || ""}`.trim() })
            continue
          }
          actionAttempts.set(key, 0)
          await writeAgentFile(relativePath, before.replace(search, replace))
          touchedFiles = true
          results.push({ path: relativePath, content: `Edited ${relativePath} (1 replacement).` })
        } else if (call.name === "list_files" || call.name === "run_command") {
          const handled = await executeNativeSideTool(call, args, relativePath)
          if (handled.touchedFiles) touchedFiles = true
          results.push(handled.result)
        } else {
          results.push({ path: call.name, content: `ERROR: unknown tool \`${call.name}\`.` })
        }
      }
      return { results, touchedFiles }
    }
    for (let round = 0; round < maxTurns && turnsRemaining > 0; round += 1) {
      turnsRemaining -= 1
      verificationResults = []

      // Wall-clock hard guardrail.
      if (Date.now() - hardStartTime > WALL_CLOCK_TIMEOUT_MS) {
        phaseLog.push(`Wall-clock timeout (${WALL_CLOCK_TIMEOUT_MS / 1000}s) reached — stopping.`)
        break
      }

      const packedConversation = packConversationByTier(conversation, modelCapability)
      const modelReply = await requestModel(packedConversation)
      finalText = modelReply.loopText
      lastReply = modelReply.parsed

      // The model's own plan_steps become the roadmap shown next to the chat.
      if (modelReply.parsed.planSteps.length > 0) {
        const active = planActiveIndex(modelReply.parsed.action, modelReply.parsed.planSteps.length)
        const planDone = modelReply.parsed.action === "final_answer" || active >= modelReply.parsed.planSteps.length
        setPlanSteps((current) =>
          modelReply.parsed.planSteps.map((title, index) => ({
            id: current[index]?.id || `agent-${Date.now()}-${index}`,
            title,
            state: planDone || index < active ? "completed" : index === active ? "running" : "pending",
          }))
        )
      }

      const reads = Array.from(finalText.matchAll(/<read_file\s+path=["']([^"']+)["'](?:\s+startLine=["'](\d+)["'])?(?:\s+endLine=["'](\d+)["'])?\s*\/?>/gi))
      const writes = Array.from(finalText.matchAll(/<write_file\s+path=["']([^"']+)["']>([\s\S]*?)<\/write_file>/gi))
      const commands = Array.from(finalText.matchAll(/<run_command(?:\s+timeoutMs=["'](\d+)["'])?>([\s\S]*?)<\/run_command>/gi))
      const fencedWrites = Array.from(
        finalText.matchAll(
          /\[(?:NEW|MODIFY)\]\s+([^\r\n]+?)(?:\s+\(\+\d+\s+-\d+\))?\s*\r?\n+```[^\r\n]*\r?\n([\s\S]*?)```/gi
        )
      )
      const patches: RegExpMatchArray[] = Array.from(finalText.matchAll(/<patch_file\s+path=["']([^"']+)["']>([\s\S]*?)<\/patch_file>/gi))
      const editFiles = Array.from(finalText.matchAll(/<edit_file\s+path=["']([^"']+)["']>([\s\S]*?)<\/edit_file>/gi))
      // `<edit_file>` is an alias for `<patch_file>`; normalize both into one list.
      for (const match of editFiles) patches.push(match)

      // --- Native tool calls (cloud models) ---
      // When the provider returns real tool_calls, execute them against the
      // workspace and feed the real results back. The XML parsing below remains
      // as a fallback for providers that only emit tagged text.
      const nativeToolCalls = Array.isArray(modelReply.toolCalls) ? modelReply.toolCalls : []
      if (nativeToolCalls.length > 0) {
        const nativeResults = await executeNativeToolCalls(nativeToolCalls)
        if (nativeResults.touchedFiles) {
          const verify = await AgentBridge.runCommandInWorkspace(workspaceRoot, "npx tsc --noEmit --pretty false")
          verificationResults.push({ path: "verification: workspace", content: `npx tsc --noEmit --pretty false\nexit=${verify.success ? "0" : "1"}\n${String(verify.stdout || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}\n${String(verify.stderr || verify.error || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}` })
          applied.push(verify.success ? "[VERIFY] workspace" : "[VERIFY FAILED] workspace")
          phaseLog.push(verify.success ? "Verified workspace (npx tsc --noEmit)" : "Workspace verification failed")
          toolActivity.push({ type: "verify", path: "workspace", detail: verify.success ? "passed" : "failed" })
        }
        const combinedNative = [...nativeResults.results, ...verificationResults]
          .map((result) => `<tool_result path="${result.path}">\n${result.content}\n</tool_result>`)
          .join("\n")
        conversation = [
          ...conversation,
          {
            role: "assistant",
            content: finalText,
            tool_calls: nativeToolCalls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args || {}) } })),
          },
          ...nativeToolCalls.map((call, index) => ({
            role: "tool",
            tool_call_id: call.id,
            name: call.name,
            content: nativeResults.results[index]?.content || "(no result)",
          })),
          { role: "user", content: `TOOL RESULTS:\n${truncateLocalText(combinedNative, contextBudget.maxToolResultsTotalChars)}\nContinue the task. Do not repeat completed tool calls; finish with a brief factual summary of the files changed.` },
        ]
        continue
      }

      if (!reads.length && !writes.length && !commands.length && !fencedWrites.length && !patches.length && !verificationResults.length) break

      const toolResults: WorkspaceToolResult[] = []
      let remainingToolChars = contextBudget.maxToolResultsTotalChars
      for (const match of reads.slice(0, 4)) {
        const relativePath = match[1].trim()
        const startLine = match[2] ? parseInt(match[2], 10) : undefined
        const endLine = match[3] ? parseInt(match[3], 10) : undefined
        const t0 = Date.now()
        const readResult = await AgentBridge.readFileInWorkspace(workspaceRoot, relativePath)
        const latency = Date.now() - t0
        const perFileBudget = Math.max(400, Math.min(contextBudget.maxToolResultChars, remainingToolChars))
        let content = readResult.success
          ? String(readResult.content || "")
          : `ERROR: ${readResult.error}`
        // Apply line-numbered window if requested.
        if (readResult.success && (startLine !== undefined || endLine !== undefined)) {
          const lines = content.split(/\r?\n/)
          const s = Math.max(1, (startLine || 1))
          const e = Math.min(lines.length, endLine !== undefined ? endLine : lines.length)
          content = lines.slice(s - 1, e).map((l, i) => `${s + i}: ${l}`).join("\n")
        }
        remainingToolChars = Math.max(0, remainingToolChars - content.length)
        toolResults.push({ path: relativePath, content })
        toolActivity.push({ type: "read", path: relativePath })
        appendTrajectoryStep({
          modelName: selectedModel,
          modelTier: modelCapability.tier,
          tool: "read_file",
          toolInput: { path: relativePath, startLine, endLine },
          toolOutput: { success: readResult.success, linesRead: content.split(/\r?\n/).length },
          latencyMs: latency,
          tokenEstimate: { input: 0, output: estimateTrajectoryTokens(content) },
          verificationExitCode: null,
          ok: readResult.success,
          error: readResult.success ? undefined : readResult.error,
        })
      }
      for (const match of writes) {
        const relativePath = match[1].trim()
        const key = `write:${relativePath}`
        const attempt = actionAttempts.get(key) || 0
        if (attempt >= PER_ACTION_RETRY_CAP) {
          toolResults.push({ path: relativePath, content: `SKIPPED: write to \`${relativePath}\` exceeded retry cap (${PER_ACTION_RETRY_CAP}).` })
          continue
        }
        actionAttempts.set(key, attempt + 1)
        await writeAgentFile(relativePath, match[2])
      }
      for (const match of fencedWrites) {
        const relativePath = match[1].trim()
        if (writes.some((write) => write[1].trim() === relativePath)) continue
        const key = `write:${relativePath}`
        const attempt = actionAttempts.get(key) || 0
        if (attempt >= PER_ACTION_RETRY_CAP) {
          toolResults.push({ path: relativePath, content: `SKIPPED: write to \`${relativePath}\` exceeded retry cap (${PER_ACTION_RETRY_CAP}).` })
          continue
        }
        actionAttempts.set(key, attempt + 1)
        await writeAgentFile(relativePath, match[2])
      }
      for (const match of patches) {
        const relativePath = match[1].trim()
        const key = `patch:${relativePath}`
        const attempt = actionAttempts.get(key) || 0
        if (attempt >= PER_ACTION_RETRY_CAP) {
          toolResults.push({ path: relativePath, content: `SKIPPED: patch to \`${relativePath}\` exceeded retry cap (${PER_ACTION_RETRY_CAP}).` })
          continue
        }
        const patch = match[2].match(/<<<<<<< SEARCH\s*\n([\s\S]*?)\n=======\s*\n([\s\S]*?)\n>>>>>>> REPLACE/)
        if (!patch) {
          actionAttempts.set(key, attempt + 1)
          const err = invalidPatchError(relativePath, "Missing <<<<<<< SEARCH / ======= / >>>>>>> REPLACE markers.")
          toolResults.push({ path: `patch: ${relativePath}`, content: err.message, error: err })
          continue
        }
        const t0 = Date.now()
        const previous = await AgentBridge.readFileInWorkspace(workspaceRoot, relativePath)
        const before = previous.success ? String(previous.content || "") : ""
        const latency = Date.now() - t0
        if (!before.includes(patch[1])) {
          actionAttempts.set(key, attempt + 1)
          const err = noMatchError(relativePath, patch[1], before, attempt + 1)
          toolResults.push({ path: `patch: ${relativePath}`, content: err.message, error: err })
          if (err.hint) toolResults.push({ path: `patch: ${relativePath}:hint`, content: err.hint })
          continue
        }
        actionAttempts.set(key, 0)
        await writeAgentFile(relativePath, before.replace(patch[1], patch[2]))
        appendTrajectoryStep({
          modelName: selectedModel,
          modelTier: modelCapability.tier,
          tool: "patch_file",
          toolInput: { path: relativePath },
          toolOutput: { success: true },
          latencyMs: latency,
          tokenEstimate: { input: 0, output: 0 },
          verificationExitCode: null,
          ok: true,
        })
      }
      for (const match of commands) {
        const timeoutMs = match[1] ? parseInt(match[1], 10) : 30000
        const command = match[2].trim()
        const key = `cmd:${command}`
        const attempt = actionAttempts.get(key) || 0
        if (attempt >= PER_ACTION_RETRY_CAP) {
          toolResults.push({ path: `command: ${command}`, content: `SKIPPED: command \`${command}\` exceeded retry cap (${PER_ACTION_RETRY_CAP}).` })
          continue
        }
        if (needsApproval("command", command) && !(await requestApproval("Approve terminal command", command))) {
          toolResults.push({ path: `command: ${command}`, content: "Not run: approval declined." })
          toolActivity.push({ type: "command", command, detail: "declined" })
          continue
        }
        executedCommands.push(command)
        resetInactivityTimer(activeRunIdRef.current)
        const t0 = Date.now()
        const commandResult = await AgentBridge.runCommandInWorkspace(workspaceRoot, command)
        const latency = Date.now() - t0
        resetInactivityTimer(activeRunIdRef.current)
        const ok = commandResult.success
        actionAttempts.set(key, ok ? 0 : (attempt + 1))
        setPlanSteps((current) => updatePlanProgress(current, current.length - 1))
        toolResults.push({
          path: `command: ${command}`,
          content: `exit=${ok ? "0" : "1"}\nstdout:\n${String(commandResult.stdout || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}\nstderr:\n${String(commandResult.stderr || commandResult.error || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}`,
        })
        applied.push(`[COMMAND] ${command}`)
        phaseLog.push(`Ran ${command}`)
        toolActivity.push({ type: "command", command })
        appendTrajectoryStep({
          modelName: selectedModel,
          modelTier: modelCapability.tier,
          tool: "run_command",
          toolInput: { command, timeoutMs },
          toolOutput: { success: ok, exitCode: ok ? 0 : 1, stdout: commandResult.stdout, stderr: commandResult.stderr },
          latencyMs: latency,
          tokenEstimate: { input: 0, output: estimateTrajectoryTokens(String(commandResult.stdout || "")) },
          verificationExitCode: ok ? 0 : 1,
          ok,
          error: ok ? undefined : commandResult.error,
        })
      }

      if (writes.length || fencedWrites.length || patches.length) {
        executedCommands.push("npx tsc --noEmit --pretty false")
        const verify = await AgentBridge.runCommandInWorkspace(workspaceRoot, "npx tsc --noEmit --pretty false")
        const verificationText = `npx tsc --noEmit --pretty false\nexit=${verify.success ? "0" : "1"}\n${String(verify.stdout || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}\n${String(verify.stderr || verify.error || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}`
        verificationResults.push({ path: "verification: workspace", content: verificationText })
        applied.push(verify.success ? "[VERIFY] workspace" : "[VERIFY FAILED] workspace")
        phaseLog.push(verify.success ? `Verified workspace (npx tsc --noEmit)` : `Workspace verification failed`)
        toolActivity.push({ type: "verify", path: "workspace", detail: verify.success ? "passed" : "failed" })
      }

      // Verification gate: if code changed and verification failed, feed diagnostics back for repair.
      const workspaceVerifyFailed = verificationResults.some((v) => v.path === "verification: workspace" && !v.content.includes("exit=0"))
      if (workspaceVerifyFailed && (writes.length || fencedWrites.length || patches.length)) {
        verificationResult = await runVerificationGate(workspaceRoot, "npx tsc --noEmit --pretty false", 0)
        const repairPrompt = `VERIFICATION FAILED: \`npx tsc --noEmit --pretty false\` exited with code ${verificationResult.exitCode}.\n\nCompiler/test diagnostics:\n${verificationResult.diagnostics.slice(0, 10).join("\n")}\n\nRepair the exact file(s) causing these errors. Read each affected file with <read_file>, apply a targeted <patch_file> fix, then re-verify with \`npx tsc --noEmit --pretty false\`. Do not claim completion until exit code is 0. If you cannot fix after ${MAX_REPAIR_PASSES} attempts, report TASK_BLOCKED with the exact remaining diagnostics.`
        conversation = [
          ...conversation,
          { role: "assistant", content: finalText },
          { role: "user", content: repairPrompt },
        ]
        continue
      }

      const combinedToolResults = [...toolResults, ...verificationResults]
        .map((result) => `<tool_result path="${result.path}">\n${result.content}\n</tool_result>`)
        .join("\n")
      conversation = [
        ...conversation,
        { role: "assistant", content: finalText },
        {
          role: "user",
          content: `TOOL RESULTS:\n${truncateLocalText(combinedToolResults, contextBudget.maxToolResultsTotalChars)}\nContinue the task. If verification failed, repair the exact error with focused self-healing passes. Do not repeat completed tool calls.`,
        },
      ]
    }

    // Layer 2: Deterministic Tool-Call Recovery Loop.
    const toolCallsExecuted = phaseLog.length > 0 || changes.length > 0 || verificationResults.length > 0
    const userRequestedCodeEdit = /\b(edit|modify|change|update|create|write|add|remove|delete|fix|patch|rewrite|implement)\b/i.test(userIntent || "")
    const userRequestedActions = userRequestedCodeEdit || /\b(command|terminal|run|execute|tsc|build|npm|node|verify|test|check|inspect|read|save|apply)\b/i.test(userIntent || "")

    if ((userRequestedActions && !toolCallsExecuted) || (userRequestedCodeEdit && changes.length === 0)) {
      // 1-pass structured tool-call recovery: remind the model of the exact tool schema.
      const recoveryPrompt = [
        `You previously failed to call any tool for this request. Do it now.`,
        `User request: ${userIntent || localInput}`,
        "",
        "Call exactly one tool with the provided function-calling interface (read_file, write_file, edit_file, list_files, run_command). If function calling is unavailable, emit exactly one tag in this XML format instead:",
        "  <read_file path=\"relative/path\" startLine=\"1\" endLine=\"80\"/> — read a workspace file (windowed by line numbers)",
        "  <write_file path=\"relative/path\">file contents</write_file> — create or replace a file",
        "  <edit_file path=\"relative/path\"><<<<<<< SEARCH\nexact old text\n=======\nreplacement text\n>>>>>>> REPLACE</edit_file> — targeted edit",
        "  <run_command>command</run_command> — run a terminal command",
        "",
        "Emit exactly one tool call and nothing else. Do not write prose, code blocks, or completion claims.",
      ].join("\n")

      try {
        const recoveryReply = await requestModel([...packConversationByTier(conversation, modelCapability), { role: "user", content: recoveryPrompt }])
        // Native tool calls in the recovery reply run through the same loop.
        if (Array.isArray(recoveryReply.toolCalls) && recoveryReply.toolCalls.length > 0) {
          const recoveryNative = await executeNativeToolCalls(recoveryReply.toolCalls)
          lastReply = recoveryReply.parsed
          finalText = recoveryReply.loopText
          if (recoveryNative.results.length > 0) {
            // Real tools already ran on disk. Verification runs here so the
            // recovery path reports a truthful exit code, then the loop ends.
            if (recoveryNative.touchedFiles) {
              const verify = await AgentBridge.runCommandInWorkspace(workspaceRoot, "npx tsc --noEmit --pretty false")
              verificationResults.push({ path: "verification: workspace", content: `npx tsc --noEmit --pretty false\nexit=${verify.success ? "0" : "1"}\n${String(verify.stdout || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}\n${String(verify.stderr || verify.error || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}` })
              applied.push(verify.success ? "[VERIFY] workspace" : "[VERIFY FAILED] workspace")
              phaseLog.push(verify.success ? "Verified workspace (npx tsc --noEmit)" : "Workspace verification failed")
              toolActivity.push({ type: "verify", path: "workspace", detail: verify.success ? "passed" : "failed" })
            }
            finalizeTrajectoryRun(runId, changes.length > 0 ? "passed" : "blocked")
            setVerdict(changes.length > 0 ? "passed" : "blocked")
            return {
              text: finalText,
              applied,
              phaseSummaries: phaseLog.length ? phaseLog.slice(-3) : ["Ran tools"],
              changes,
              toolActivity,
              reply: lastReply ?? undefined,
              noToolCallsExecuted: false,
            }
          }
        }
        const recoveryText = recoveryReply.loopText
        lastReply = recoveryReply.parsed
        const recoveryReads = Array.from(recoveryText.matchAll(/<read_file\s+path=["']([^"']+)["'](?:\s+startLine=["'](\d+)["'])?(?:\s+endLine=["'](\d+)["'])?\s*\/?>/gi))
        const recoveryWrites = Array.from(recoveryText.matchAll(/<write_file\s+path=["']([^"']+)["']>([\s\S]*?)<\/write_file>/gi))
        const recoveryCommands = Array.from(recoveryText.matchAll(/<run_command(?:\s+timeoutMs=["'](\d+)["'])?>([\s\S]*?)<\/run_command>/gi))
        const recoveredResults: WorkspaceToolResult[] = []

        if (recoveryReads.length || recoveryWrites.length || recoveryCommands.length) {
          for (const match of recoveryReads.slice(0, 4)) {
            const relativePath = match[1].trim()
            const startLine = match[2] ? parseInt(match[2], 10) : undefined
            const endLine = match[3] ? parseInt(match[3], 10) : undefined
            const t0 = Date.now()
            const readResult = await AgentBridge.readFileInWorkspace(workspaceRoot, relativePath)
            const latency = Date.now() - t0
            let content = readResult.success
              ? String(readResult.content || "")
              : `ERROR: ${readResult.error}`
            if (readResult.success && (startLine !== undefined || endLine !== undefined)) {
              const lines = content.split(/\r?\n/)
              const s = Math.max(1, (startLine || 1))
              const e = Math.min(lines.length, endLine !== undefined ? endLine : lines.length)
              content = lines.slice(s - 1, e).map((l, i) => `${s + i}: ${l}`).join("\n")
            }
            recoveredResults.push({ path: relativePath, content })
            appendTrajectoryStep({
              modelName: selectedModel,
              modelTier: modelCapability.tier,
              tool: "read_file",
              toolInput: { path: relativePath, startLine, endLine },
              toolOutput: { success: readResult.success, linesRead: content.split(/\r?\n/).length },
              latencyMs: latency,
              tokenEstimate: { input: 0, output: estimateTrajectoryTokens(content) },
              verificationExitCode: null,
              ok: readResult.success,
              error: readResult.success ? undefined : readResult.error,
            })
          }
          for (const match of recoveryWrites) {
            const relativePath = match[1].trim()
            const t0 = Date.now()
            await writeAgentFile(relativePath, match[2])
            const latency = Date.now() - t0
            appendTrajectoryStep({
              modelName: selectedModel,
              modelTier: modelCapability.tier,
              tool: "write_file",
              toolInput: { path: relativePath },
              toolOutput: { success: true },
              latencyMs: latency,
              tokenEstimate: { input: estimateTrajectoryTokens(match[2]), output: 0 },
              verificationExitCode: null,
              ok: true,
            })
          }
          for (const match of recoveryCommands) {
            const command = match[1].trim()
            executedCommands.push(command)
        resetInactivityTimer(activeRunIdRef.current)
        const commandResult = await AgentBridge.runCommandInWorkspace(workspaceRoot, command)
        resetInactivityTimer(activeRunIdRef.current)
            const t0 = Date.now()
            const ok = commandResult.success
            const latency = Date.now() - t0
            appendTrajectoryStep({
              modelName: selectedModel,
              modelTier: modelCapability.tier,
              tool: "run_command",
              toolInput: { command },
              toolOutput: { success: ok, exitCode: ok ? 0 : 1 },
              latencyMs: latency,
              tokenEstimate: { input: 0, output: estimateTrajectoryTokens(String(commandResult.stdout || "")) },
              verificationExitCode: ok ? 0 : 1,
              ok,
            })
            recoveredResults.push({
              path: `command: ${command}`,
              content: `exit=${ok ? "0" : "1"}\nstdout:\n${String(commandResult.stdout || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}\nstderr:\n${String(commandResult.stderr || commandResult.error || "").slice(-LOCAL_VERIFICATION_CHAR_LIMIT)}`,
            })
            applied.push(`[COMMAND] ${command}`)
            phaseLog.push(`Ran ${command}`)
            toolActivity.push({ type: "command", command })
          }
        }
        if (recoveredResults.length > 0) {
            const combinedToolResults = recoveredResults
              .map((result) => `<tool_result path="${result.path}">\n${result.content}\n</tool_result>`)
              .join("\n")
            conversation = [
              ...conversation,
              { role: "assistant", content: finalText },
              {
                role: "user",
                content: `TOOL RESULTS:\n${truncateLocalText(combinedToolResults, 2200)}\nContinue the task and finish with a concise summary.`,
              },
            ]
          }
      } catch {
        // Recovery request failed — fall through to safe-command fallback.
      }

      // Safe-command extractor fallback: execute explicitly requested safe commands directly.
      const safeCmdMatch = SAFE_VERIFICATION_COMMANDS.find((c) => c.pattern.test(userIntent || ""))
      if (safeCmdMatch) {
        try {
          executedCommands.push(safeCmdMatch.command)
          const verifyResult = await AgentBridge.runCommandInWorkspace(workspaceRoot, safeCmdMatch.command)
          const verifyBlock = formatVerificationBlock(safeCmdMatch.command, verifyResult)
          applied.push(`[VERIFY] ${safeCmdMatch.command}`)
          phaseLog.push(verifyResult.success ? `Verified via ${safeCmdMatch.command}` : `Verification failed: ${safeCmdMatch.command}`)
          const finalResponse = `${finalText ? `${finalText}\n\n` : ""}${verifyBlock}`
          finalizeTrajectoryRun(runId, verifyResult.success ? "passed" : "failed")
          setVerdict(verifyResult.success ? "passed" : "failed")
          return {
            text: finalResponse,
            applied,
            phaseSummaries: [verifyResult.success ? `Verified via ${safeCmdMatch.command} (Exit code: 0)` : `Verification failed: ${safeCmdMatch.command} (Exit code: 1)`],
            changes,
            toolActivity,
            reply: lastReply ?? undefined,
            noToolCallsExecuted: false,
          }
        } catch {
          // Fall through to final no-tool-calls response.
        }
      }

      setPlanSteps((current) => current.map((step) => ({ ...step, state: "failed" })))
      finalizeTrajectoryRun(runId, "blocked")
      setVerdict("blocked")
      return {
        text: finalText,
        applied: [],
        phaseSummaries: ["No tool calls executed yet — retrying or inspecting workspace"],
        changes: [],
        toolActivity,
        reply: lastReply ?? undefined,
        noToolCallsExecuted: true,
      }
    }

    // Deterministic verification fallback: if the prompt requested a safe check and no real command execution ran it, execute it locally.
    const normalizeVerifyCmd = (cmd: string) =>
      cmd.trim().replace(/\s+--pretty\s+false\b/gi, "").replace(/\s+/g, " ").toLowerCase()
    const promptCorpus = `${userIntent || ""}\n${latestUserMessage?.content || ""}`
    const requestedVerifyCmd = SAFE_VERIFICATION_COMMANDS.find((c) => c.pattern.test(promptCorpus))
    const alreadyExecutedVerify = requestedVerifyCmd
      ? executedCommands.some((cmd) => {
          const normExec = normalizeVerifyCmd(cmd)
          const normReq = normalizeVerifyCmd(requestedVerifyCmd.command)
          return normExec === normReq || normExec.startsWith(`${normReq} `)
        })
      : false
    if (requestedVerifyCmd && !alreadyExecutedVerify) {
      try {
        executedCommands.push(requestedVerifyCmd.command)
        const verifyResult = await AgentBridge.runCommandInWorkspace(workspaceRoot, requestedVerifyCmd.command)
        applied.push(`[VERIFY] ${requestedVerifyCmd.command}`)
        phaseLog.push(verifyResult.success ? `Verified via ${requestedVerifyCmd.command} (Exit code: 0)` : `Verification failed: ${requestedVerifyCmd.command} (Exit code: 1)`)
        finalText = `${finalText ? `${finalText}\n\n` : ""}${formatVerificationBlock(requestedVerifyCmd.command, verifyResult)}`
      } catch {
        // Ignore fallback execution errors and return the model output as-is.
      }
    }

    // End-of-turn verification gate (final completion contract).
    const hasCodeChanges = changes.length > 0
    if (hasCodeChanges && !verificationResult) {
      verificationResult = await runVerificationGate(workspaceRoot, "npx tsc --noEmit --pretty false", 0)
    }

    // Compact phase summaries: count-based instead of per-file line dumps.
    const updatedFiles = phaseLog.filter((line) => line.startsWith("Updated ")).length
    const skippedFiles = phaseLog.filter((line) => line.startsWith("Skipped ")).length
    const ranCommands = phaseLog.filter((line) => line.startsWith("Ran ")).length
    const verifiedItems = phaseLog.filter((line) => line.startsWith("Verified ")).length
    const failedVerifications = phaseLog.filter((line) => line.startsWith("Verification failed")).length

    // No-op prevention: if user asked for code changes but no edits happened,
    // require an explicit explanation instead of silently claiming completion.
    const requestsCodeChange = /\b(edit|modify|change|update|create|write|fix|patch|rewrite|implement|apply|delete|remove)\b/i.test(userIntent || "")
    const anyFileEdit = changes.length > 0 || updatedFiles > 0
    if (requestsCodeChange && !anyFileEdit && !toolCallsExecuted) {
      finalText = `${finalText ? `${finalText}\n\n` : ""}No file changes were made. The request could not be completed because no concrete file patch was produced. Please specify the exact file path and changes needed, or clarify if this was intended as a read-only inspection.`
    }

    const phaseSummaries: string[] = []
    if (updatedFiles > 0) phaseSummaries.push(`Updated ${updatedFiles} file${updatedFiles > 1 ? "s" : ""}`)
    if (skippedFiles > 0) phaseSummaries.push(`Skipped ${skippedFiles} file${skippedFiles > 1 ? "s" : ""} (approval declined)`)
    if (ranCommands > 0) phaseSummaries.push(`Ran ${ranCommands} command${ranCommands > 1 ? "s" : ""}`)
    if (verifiedItems > 0) phaseSummaries.push(`Verified ${verifiedItems} item${verifiedItems > 1 ? "s" : ""}`)
    if (failedVerifications > 0) phaseSummaries.push(`${failedVerifications} verification${failedVerifications > 1 ? "s" : ""} failed`)

    // Finalize trajectory + task checkpoint with verdict.
    const finalVerdict = verificationResult?.verdict === "passed" ? "passed" : verificationResult?.verdict === "blocked" ? "blocked" : (hasCodeChanges ? "failed" : "passed")
    finalizeTrajectoryRun(runId, finalVerdict)
    setVerdict(finalVerdict)
    const finalizedCheckpoint = finalizeCheckpoint(checkpoint, finalVerdict === "blocked" ? "blocked" : finalVerdict === "passed" ? "completed" : "failed")
    setTaskCheckpointState(finalizedCheckpoint)
    saveTaskCheckpoint(finalizedCheckpoint)

    return { text: finalText, applied, phaseSummaries, changes, toolActivity, reply: lastReply ?? undefined }
  }

  const runLocalAgent = async (workspaceRoot: string, initialMessages: ChatMessage[]): Promise<AgentRunResult> => {
    if (shouldUseLocalFastPath(initialMessages)) {
      const latest = [...initialMessages].reverse().find((message) => message.role === "user")
      const result = await AgentBridge.askLocalAI([
        { role: "system", content: `${AMERICAN_ENGLISH_INSTRUCTION} You are Turaen's fast local assistant. Answer briefly and directly. Do not inspect files, use tools, or provide a generic summary.` },
        toModelMessage(latest ?? { id: "latest", role: "user", content: "" }),
      ], { fastPath: true, repeat_penalty: 1.15 } as any)
      if (!result.success) throw new Error(result.error || "Local Ollama request failed")
      return { text: String(result.text || result.content || ""), applied: [], phaseSummaries: [], changes: [], toolActivity: [] }
    }
    return runAgentWithTools(workspaceRoot, initialMessages, async (conversation) => {
      const withDepth = applyThinkingDepthToMessages(conversation as any[], thinkingDepth)
      const result = await AgentBridge.askLocalAI(withDepth as any, { structured: false, repeat_penalty: 1.15, max_tokens: thinkingDepthMaxTokens(thinkingDepth), thinkingDepth } as any)
      if (!result.success) throw new Error(result.error || "Local Ollama request failed")
      return toAgentModelReply(String(result.text || result.content || ""))
    }, LOCAL_OLLAMA_NUM_CTX)
  }

  const runAzureAgent = (workspaceRoot: string, initialMessages: ChatMessage[], apiKey: string) =>
    runAgentWithTools(workspaceRoot, initialMessages, async (conversation) => {
      const withDepth = applyThinkingDepthToMessages(conversation as any[], thinkingDepth)
      // In the desktop app the Electron main process owns the Azure AI Foundry
      // credentials and streams tokens locally. In the browser we fall back to
      // the Next.js route handler, which reads the same env vars server-side.
      if (AgentBridge.isElectron()) {
        const result = await AgentBridge.askCloudAI(withDepth as any, { model: ALLOWED_CLOUD_MODEL, max_tokens: thinkingDepthMaxTokens(thinkingDepth), thinkingDepth } as any)
        if (!result.success) throw new Error(result.error || `${ALLOWED_CLOUD_MODEL_LABEL} request failed`)
        return toAgentModelReply(String(result.text || result.content || ""), result.toolCalls)
      }

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": apiKey,
        },
        body: JSON.stringify({
          messages: withDepth,
          model: ALLOWED_CLOUD_MODEL,
          stream: false,
          thinkingDepth,
          max_tokens: thinkingDepthMaxTokens(thinkingDepth),
        }),
        signal: abortControllerRef.current?.signal,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Azure AI Foundry responded with ${response.status}`)
      // Native tool calls returned by the route handler drive the same loop.
      return toAgentModelReply(String(data.response || ""), Array.isArray(data.toolCalls) ? data.toolCalls : undefined)
    }, LOCAL_OLLAMA_LARGE_NUM_CTX)

  /**
   * Runs the on-demand Cloud GPU (Modal, scale-to-zero) agent loop.
   *
   * The request goes through `/api/gpu/chat`, which enforces the Pro Plan GPU
   * quota / Pay-As-You-Go credit gate before waking the GPU, meters only the
   * active execution window (2x markup), and returns the updated usage so the
   * sidebar indicator can refresh.
   */
  const runGpuAgent = (workspaceRoot: string, initialMessages: ChatMessage[]) =>
    runAgentWithTools(workspaceRoot, initialMessages, async (conversation) => {
      setGpuWaking(true)
      try {
        const response = await fetch("/api/gpu/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: applyThinkingDepthToMessages(conversation as any[], thinkingDepth),
            model: "llama3-32b",
            stream: false,
            thinkingDepth,
            max_tokens: thinkingDepthMaxTokens(thinkingDepth),
          }),
          signal: abortControllerRef.current?.signal,
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) {
          // Surface the overdue lock (HTTP 402 BILLING_OVERDUE) in the sidebar.
          if (data.code === "BILLING_OVERDUE") {
            setGpuUsage((current) => ({ ...current, locked: true, dueInvoice: data.billing?.dueInvoice ?? current.dueInvoice }))
            throw new Error(String(data.error || "Cloud GPU is paused: an invoice is overdue."))
          }
          // Surface an unconfigured self-hosted GPU (HTTP 503 GPU_NOT_CONFIGURED).
          if (data.code === "GPU_NOT_CONFIGURED") {
            setGpuUsage((current) => ({ ...current, configured: false }))
            throw new Error(String(data.error || "Self-hosted Cloud GPU is not configured."))
          }
          throw new Error(data.error || `Cloud GPU responded with ${response.status}`)
        }
        setGpuUsage((current) => ({
          remainingQuota: typeof data.remainingQuota === "number" ? data.remainingQuota : current.remainingQuota,
          remainingCredits: typeof data.remainingCredits === "number" ? data.remainingCredits : current.remainingCredits,
          usagePercent: typeof data.usagePercent === "number" ? data.usagePercent : current.usagePercent,
          lastBilledAmount: Number(data.billedAmount) || 0,
          lastActiveSeconds: Number(data.activeSeconds) || 0,
          draftAmountUsd: Number(data.billing?.dueInvoice?.amountUsd) || current.draftAmountUsd,
          dueInvoice: data.billing?.dueInvoice ?? null,
          locked: Boolean(data.billing?.locked),
          // Provenance: which model/GPU actually produced this reply.
          servedModel: typeof data.provenance?.servedModel === "string" ? data.provenance.servedModel : current.servedModel,
          gpuType: typeof data.provenance?.gpu === "string" ? data.provenance.gpu : current.gpuType,
          configured: true,
        }))
        return toAgentModelReply(String(data.reply || ""))
      } finally {
        setGpuWaking(false)
      }
    }, LOCAL_OLLAMA_LARGE_NUM_CTX)

  /**
   * Applies a `/api/gpu/invoice*` response to the sidebar billing meter.
   * Shared by the initial load and the `Pay Invoice` action.
   */
  const applyGpuBillingPayload = (data: any) => {
    if (!data || typeof data !== "object") return
    const billing = data.billing ?? {}
    setGpuUsage((current) => ({
      remainingQuota: typeof data.remainingQuota === "number" ? data.remainingQuota : current.remainingQuota,
      remainingCredits:
        typeof data.remainingCredits === "number" ? data.remainingCredits : typeof billing.remainingCredits === "number" ? billing.remainingCredits : current.remainingCredits,
      usagePercent: typeof data.usagePercent === "number" ? data.usagePercent : typeof billing.usagePercent === "number" ? billing.usagePercent : current.usagePercent,
      lastBilledAmount: current.lastBilledAmount,
      lastActiveSeconds: current.lastActiveSeconds,
      draftAmountUsd: typeof data.draftAmountUsd === "number" ? data.draftAmountUsd : current.draftAmountUsd,
      dueInvoice: data.dueInvoice ?? billing.dueInvoice ?? null,
      locked: Boolean(typeof data.locked === "boolean" ? data.locked : billing.locked),
      // Provenance/config never regress to unknown once a payload learns them.
      servedModel: current.servedModel,
      gpuType: current.gpuType,
      configured: typeof data.configured === "boolean" ? data.configured : current.configured,
    }))
  }

  /** Loads the current GPU billing/invoice state (no GPU wake-up). */
  const loadGpuBilling = useCallback(async () => {
    try {
      const response = await fetch("/api/gpu/invoice", { cache: "no-store" })
      const data = await response.json().catch(() => ({}))
      if (response.ok) applyGpuBillingPayload(data)
      // Also learn which model/GPU is configured (provenance, never the URL).
      const capabilities = await fetch("/api/gpu/capabilities", { cache: "no-store" })
      const caps = await capabilities.json().catch(() => ({}))
      if (capabilities.ok) {
        setGpuUsage((current) => ({
          ...current,
          configured: Boolean(caps.available),
          servedModel: typeof caps.model?.servedModel === "string" ? caps.model.servedModel : current.servedModel,
          gpuType: typeof caps.gpu?.type === "string" ? caps.gpu.type : current.gpuType,
        }))
      }
    } catch { /* Billing state is best-effort; the panel falls back to defaults. */ }
  }, [])

  useEffect(() => { void loadGpuBilling() }, [loadGpuBilling])

  /**
   * Releases the idle self-hosted GPU immediately (scale-to-zero). No request is
   * dispatched and nothing is billed; the panel just confirms the GPU is idle.
   */
  const scaleGpuToZero = async () => {
    if (gpuScaling) return
    setGpuScaling(true)
    setGpuBillingNotice(null)
    try {
      const response = await fetch("/api/gpu/chat", { method: "DELETE" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Could not release the GPU (HTTP ${response.status}).`)
      setGpuBillingNotice(String(data.message || "Self-hosted GPU released."))
    } catch (error) {
      setGpuBillingNotice(error instanceof Error ? error.message : "Could not release the GPU.")
    } finally {
      setGpuScaling(false)
    }
  }

  /** Settles the outstanding GPU invoice and clears the billing lock. */
  const payGpuInvoice = async () => {
    if (gpuPaying) return
    // Guest gate: paying an invoice requires an authenticated account.
    if (requireAuth("pay your Cloud GPU invoice")) return
    setGpuPaying(true)
    setGpuBillingNotice(null)
    try {
      const response = await fetch("/api/gpu/invoice/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(gpuUsage.dueInvoice?.invoiceId ? { invoiceId: gpuUsage.dueInvoice.invoiceId } : {}),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Invoice payment failed (HTTP ${response.status}).`)
      applyGpuBillingPayload({ ...data, locked: false, dueInvoice: null })
      setGpuBillingNotice(String(data.message || "Invoice paid. Cloud GPU re-enabled."))
    } catch (error) {
      setGpuBillingNotice(error instanceof Error ? error.message : "Invoice payment failed.")
    } finally {
      setGpuPaying(false)
    }
  }

  // --- Dynamic System-Synced Theme Engine ---
  const syncAppTheme = useCallback((forcedTheme?: string) => {
    const storedTheme = forcedTheme || localStorage.getItem("ideaai_theme") || "System"
    let isDark = false

    if (storedTheme === "Dark") {
      isDark = true
    } else if (storedTheme === "Light") {
      isDark = false
    } else {
      isDark = window.matchMedia("(prefers-color-scheme: dark)").matches
    }

    if (isDark) {
      document.documentElement.classList.add("dark")
      document.documentElement.classList.remove("light")
      document.body.classList.add("dark")
      document.body.classList.remove("light")
    } else {
      document.documentElement.classList.remove("dark")
      document.documentElement.classList.add("light")
      document.body.classList.remove("dark")
      document.body.classList.add("light")
    }
    document.documentElement.dataset.ideaaiTheme = isDark ? "dark" : "light"
    document.documentElement.style.colorScheme = isDark ? "dark" : "light"

    // Sync electron nativeTheme if in desktop
    const bridge = (window as Window & { electronAPI?: { invoke: (name: string, ...args: any[]) => Promise<unknown> } }).electronAPI
    if (bridge) {
      void bridge.invoke("theme:set", isDark ? "dark" : "light").catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    syncAppTheme()

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)")
    const handleChange = () => {
      const current = localStorage.getItem("ideaai_theme") || "System"
      if (current === "System") {
        syncAppTheme()
      }
    }
    mediaQuery.addEventListener("change", handleChange)
    return () => mediaQuery.removeEventListener("change", handleChange)
  }, [syncAppTheme])

  // --- App Hydration & Persistent Project Loading ---
  useEffect(() => {
    const storedActiveChatId = localStorage.getItem("ideaai_active_chat") || `chat-${Date.now()}`
    const storedFont = localStorage.getItem("ideaai_typography")
    const stacks: Record<string, string> = { Inter: "'Turaen Sans'" }
    document.documentElement.style.setProperty(
      "--font-sans",
      stacks[storedFont || ""] || "'Turaen Sans'"
    )

    const storedProjects = readStoredJson<Project[]>("ideaai_projects", [])
    setProjects(storedProjects)

    // Restore last active project
    const lastActive = localStorage.getItem(LAST_PROJECT_KEY)
    if (lastActive && storedProjects.some((p) => p.name === lastActive)) {
      setSelectedProject(lastActive)
    } else if (storedProjects.length > 0) {
      setSelectedProject(storedProjects[0].name)
    }

    const savedSessions = readStoredJson<ChatSession[]>(CHAT_HISTORY_KEY, [])
    setChatSessions(savedSessions)
    setMessages(normalizeMessages(readStoredJson<ChatMessage[]>(CURRENT_CHAT_KEY, [])))
    setActiveChatId(storedActiveChatId)
    setTerminalShell(localStorage.getItem("ideaai_shell") || "PowerShell")
    setTerminalFontSize(Number(localStorage.getItem("ideaai_terminalFontSize")) || 13)
    setHasHydrated(true)
  }, [])

  useEffect(() => {
    if (hasHydrated) localStorage.setItem("ideaai_projects", JSON.stringify(projects))
  }, [projects, hasHydrated])

  useEffect(() => {
    if (hasHydrated && selectedProject) {
      localStorage.setItem(LAST_PROJECT_KEY, selectedProject)
    }
  }, [selectedProject, hasHydrated])

  useEffect(() => {
    if (hasHydrated && activeChatId) {
      localStorage.setItem(CURRENT_CHAT_KEY, JSON.stringify(messages))
      localStorage.setItem("ideaai_active_chat", activeChatId)
    }

    const lastMessage = messages[messages.length - 1]
    const isNewUserTurn = lastMessage && lastMessage.role === "user" && lastMessage.id !== lastScrolledMessageIdRef.current
    const streamingJustEnded = prevStatusRef.current !== "ready" && status === "ready"
    const shouldScroll = isNewUserTurn || streamingJustEnded

    if (shouldScroll && messagesEndRef.current) {
      lastScrolledMessageIdRef.current = lastMessage?.id ?? null
      messagesEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" })
    }

    prevStatusRef.current = status
  }, [messages, activeChatId, hasHydrated, status])

  useEffect(() => {
    if (status !== "submitted") return
    const timer = window.setInterval(() => {
      if (thinkingStartedAtRef.current) {
        setThinkingSeconds(Math.max(1, Math.round((Date.now() - thinkingStartedAtRef.current) / 1000)))
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [status])

  useEffect(() => {
    if (!hasHydrated || !activeChatId || messages.length === 0) return
    setChatSessions((previous) => {
      const nextSession: ChatSession = {
        id: activeChatId,
        title: sessionTitle(messages),
        messages,
        updatedAt: Date.now(),
        workspacePath: selectedProject || undefined,
      }
      const withoutCurrent = previous.filter((session) => session.id !== activeChatId)
      const next = [nextSession, ...withoutCurrent].slice(0, 50)
      localStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(next))
      return next
    })
  }, [messages, activeChatId, selectedProject, hasHydrated])

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser) {
        // Anonymous Firebase users are still guests for gating purposes.
        const anonymous = Boolean((currentUser as { isAnonymous?: boolean }).isAnonymous)
        setUserEmail(currentUser.email)
        setUserName(currentUser.displayName || currentUser.email?.split("@")[0] || (anonymous ? "Guest" : "User"))
        setIsAuthenticated(!anonymous && Boolean(currentUser.email))
      } else {
        setUserEmail(null)
        setUserName(null)
        setIsAuthenticated(false)
      }
      setAuthLoading(false)
    })
    return () => unsubscribe()
  }, [])

  /** Restores the last thinking-depth choice, defaulting to "None". */
  useEffect(() => {
    setThinkingDepth(normalizeThinkingDepth(localStorage.getItem("ideaai_thinking_depth")))
  }, [])

  const selectThinkingDepth = useCallback((depth: ThinkingDepth) => {
    setThinkingDepth(depth)
    try { localStorage.setItem("ideaai_thinking_depth", depth) } catch { /* storage unavailable */ }
  }, [])

  useEffect(() => {
    if (!workspaceRoot || !AgentBridge.isElectron()) {
      setGitBranch("main")
      setGitStatus(null)
      return
    }
    let active = true
    void AgentBridge.getGitStatus(workspaceRoot).then((result) => {
      if (active) {
        setGitStatus(result)
        setGitBranch(result.branch || "main")
      }
    })
    return () => {
      active = false
    }
  }, [workspaceRoot])

  useEffect(() => {
    if (!workspaceRoot || !AgentBridge.isElectron()) {
      setWorkspaceEntries([])
      return
    }
    let active = true
    void AgentBridge.inspectWorkspace(workspaceRoot).then((result) => {
      if (active && result.success && Array.isArray(result.content)) {
        setWorkspaceEntries(result.content.map((entry) => ({ path: entry.path, isDirectory: entry.isDirectory })))
      }
    })
    return () => {
      active = false
    }
  }, [workspaceRoot])

  /** Flush buffered Ollama tokens into the single live assistant message. */
  const flushLocalStream = useCallback(() => {
    if (localStreamFrameRef.current !== null) {
      cancelAnimationFrame(localStreamFrameRef.current)
      localStreamFrameRef.current = null
    }
    const chunk = localStreamBufferRef.current
    localStreamBufferRef.current = ""
    if (!chunk || localStreamClosedRef.current) return
    const messageId = localStreamMessageIdRef.current || createMessageId()
    localStreamMessageIdRef.current = messageId
    setMessages((current) => {
      const existing = current.find((message) => message.id === messageId)
      if (existing) return current.map((message) => message.id === messageId ? { ...message, content: message.content + chunk } : message)
      return [...current, { id: messageId, role: "assistant", content: chunk }]
    })
  }, [])

  /**
   * Replace the live stream message in place. Reusing the same message id is
   * what keeps one prompt from producing a streamed reply plus a second final
   * reply, and prevents a late token flush from creating an empty trailing turn.
   */
  const finalizeAssistantMessage = useCallback((content: string, meta?: { model?: string; durationSeconds?: number; tokensPerSecond?: number }) => {
    if (localStreamFrameRef.current !== null) {
      cancelAnimationFrame(localStreamFrameRef.current)
      localStreamFrameRef.current = null
    }
    localStreamBufferRef.current = ""
    localStreamClosedRef.current = true
    const streamId = localStreamMessageIdRef.current
    localStreamMessageIdRef.current = null
    const messageId = streamId || createMessageId()
    setMessages((current) => {
      const cleaned = current.filter((message) => message.id === messageId || message.role !== "assistant" || message.content.trim())
      const existingIndex = cleaned.findIndex((message) => message.id === messageId)
      if (existingIndex >= 0) {
        const next = [...cleaned]
        next[existingIndex] = { ...next[existingIndex], content, ...meta }
        return next
      }
      return [...cleaned, { id: messageId, role: "assistant", content, ...meta }]
    })
  }, [])

  const clearInactivityTimer = useCallback(() => {
    if (inactivityTimerRef.current !== null) {
      window.clearTimeout(inactivityTimerRef.current)
      inactivityTimerRef.current = null
    }
  }, [])

  const clearHardTurnTimer = useCallback(() => {
    if (hardTurnTimerRef.current !== null) {
      window.clearTimeout(hardTurnTimerRef.current)
      hardTurnTimerRef.current = null
    }
  }, [])

  const appendStreamNotice = useCallback((notice: string) => {
    const buffered = localStreamBufferRef.current.trim()
    localStreamBufferRef.current = ""
    if (localStreamFrameRef.current !== null) {
      cancelAnimationFrame(localStreamFrameRef.current)
      localStreamFrameRef.current = null
    }
    const streamId = localStreamMessageIdRef.current
    localStreamMessageIdRef.current = null
    setMessages((current) => {
      const existing = streamId ? current.find((m) => m.id === streamId) : undefined
      const base = (existing?.content || buffered || "").trim()
      const nextContent = base ? `${base}\n\n> ${notice}` : notice
      if (existing) {
        return current.map((m) => (m.id === streamId ? { ...m, content: nextContent, model: selectedModel } : m))
      }
      return [...current, { id: createMessageId(), role: "assistant", content: nextContent, model: selectedModel }]
    })
  }, [selectedModel])

  const startHardTurnTimer = useCallback((runId: number) => {
    clearHardTurnTimer()
    hardTurnTimerRef.current = window.setTimeout(() => {
      if (activeRunIdRef.current !== runId) return
      activeRunIdRef.current += 1
      clearInactivityTimer()
      localStreamClosedRef.current = true
      abortControllerRef.current?.abort()
      void AgentBridge.abortLocalAI(); void AgentBridge.abortCloudAI()
      setError(new Error("Turn exceeded maximum execution time (180s)."))
      setStatus("ready")
      setPlanSteps((current) => current.map((step) => (step.state === "running" ? { ...step, state: "failed" } : step)))
      appendStreamNotice("**Execution Timeout:** Turn exceeded the 180-second limit and was stopped. Please retry or switch models.")
    }, 180_000)
  }, [appendStreamNotice, clearHardTurnTimer, clearInactivityTimer])

  const resetInactivityTimer = useCallback((runId: number) => {
    clearInactivityTimer()
    inactivityTimerRef.current = window.setTimeout(() => {
      if (activeRunIdRef.current !== runId) return
      activeRunIdRef.current += 1
      localStreamClosedRef.current = true
      abortControllerRef.current?.abort()
      void AgentBridge.abortLocalAI(); void AgentBridge.abortCloudAI()
      setError(new Error("The model stopped responding (inactivity timeout)."))
      setStatus("ready")
      setPlanSteps((current) => current.map((step) => (step.state === "running" ? { ...step, state: "failed" } : step)))
      appendStreamNotice("**Execution Timeout:** No progress received for 90 seconds. Please retry or switch models.")
    }, 90_000)
  }, [appendStreamNotice, clearInactivityTimer])

  useEffect(() => {
    const unsubscribe = AgentBridge.onLocalToken(({ token, done }) => {
      if (localStreamClosedRef.current) return
      const currentRunId = activeRunIdRef.current
      resetInactivityTimer(currentRunId)

      if (token) {
        const isNewlineToken = /^(?:\\n|\r?\n)+$/.test(token)
        if (isNewlineToken) {
          newlineRunRef.current += (token.match(/\\n|\n/g) || []).length
        } else {
          newlineRunRef.current = 0
        }

        if (newlineRunRef.current >= 18 || /(?:\\n|\r?\n){18,}$/.test(localStreamBufferRef.current + token)) {
          localStreamClosedRef.current = true
          newlineRunRef.current = 0
          console.warn("[LocalStream] Newline repetition guard triggered", {
            model: selectedModel,
            newlineRun: newlineRunRef.current,
            tail: (localStreamBufferRef.current + token).slice(-80),
          })
          localStreamBufferRef.current = ""
          if (localStreamFrameRef.current !== null) {
            cancelAnimationFrame(localStreamFrameRef.current)
            localStreamFrameRef.current = null
          }
          clearInactivityTimer()
          abortControllerRef.current?.abort()
          void AgentBridge.abortLocalAI(); void AgentBridge.abortCloudAI()
          const streamId = localStreamMessageIdRef.current
          localStreamMessageIdRef.current = null
          setMessages((current) => {
            const existing = streamId ? current.find((m) => m.id === streamId) : undefined
            const cleaned = (existing?.content || "").replace(/(?:\\n|\r?\n|\s)+$/g, "").trim()
            const notice = cleaned
              ? `${cleaned}\n\n*(Stopped: model entered a newline repetition loop. Please retry or ask to write the file directly.)*`
              : "Model entered a newline repetition loop and was stopped. Please retry or ask to write the file directly."
            if (existing) {
              return current.map((m) => (m.id === streamId ? { ...m, content: notice, model: selectedModel } : m))
            }
            return [...current, { id: createMessageId(), role: "assistant", content: notice, model: selectedModel }]
          })
          setPlanSteps((current) => current.map((step) => (step.state === "running" ? { ...step, state: "failed" } : step)))
          setStatus("ready")
          return
        }

        localStreamBufferRef.current += token
      }
      if (done) {
        // Flush the final tokens before the promise resolves; never leave a
        // delayed animation frame that appends a second assistant bubble.
        newlineRunRef.current = 0
        flushLocalStream()
        return
      }
      setStatus("streaming")
      if (localStreamFrameRef.current !== null) return
      localStreamFrameRef.current = requestAnimationFrame(() => {
        window.setTimeout(() => flushLocalStream(), 30)
      })
    })
    return () => {
      unsubscribe()
      clearInactivityTimer()
      if (localStreamFrameRef.current !== null) {
        cancelAnimationFrame(localStreamFrameRef.current)
        localStreamFrameRef.current = null
      }
    }
  }, [clearInactivityTimer, flushLocalStream, resetInactivityTimer])

  const stop = () => {
    activeRunIdRef.current += 1
    clearInactivityTimer()
    clearHardTurnTimer()
    newlineRunRef.current = 0
    abortControllerRef.current?.abort()
    void AgentBridge.abortLocalAI()
    void AgentBridge.abortCloudAI()
    localStreamClosedRef.current = true
    if (localStreamFrameRef.current !== null) {
      cancelAnimationFrame(localStreamFrameRef.current)
      localStreamFrameRef.current = null
    }
    localStreamBufferRef.current = ""
    setPlanSteps((current) => current.map((step) => (step.state === "running" ? { ...step, state: "failed" } : step)))
    setStatus("ready")
  }

  // Only the structured `message` (plus plan/thought metadata) is persisted;
  // raw model JSON is never written into a chat bubble.
  const buildAssistantResponse = (result: AgentRunResult, duration: number, modelName: string) => {
    const capability = getModelCapabilityProfile(modelName)
    const formatted = result.reply
      ? formatAgentReplyForChat(result.reply, { done: true })
      : stripToolXml(String(result.text || "").trim())
    // When the model was asked to edit files or run commands but made no real
    // tool calls, never accept a fake "completed" claim — surface the truth.
    if (result.noToolCallsExecuted) {
      return `No tool calls executed yet — retrying or inspecting workspace`
    }
    const rawText = String(result.text || "").trim()
    const verifyMatch = rawText.match(/Verification \(`[^`]+`\):[\s\S]*$/)
    let body = formatted || (result.phaseSummaries.length ? result.phaseSummaries.join(" ") : "Step complete.")
    body = stripToolXml(body)
    if (verifyMatch && !body.includes(verifyMatch[0])) {
      body = `${body}\n\n${verifyMatch[0]}`
    }

    // --- Compact Tool Activity Log (deterministic UI, zero extra LLM tokens) ---
    let toolLog = ""
    if (result.toolActivity && result.toolActivity.length > 0) {
      const lines = result.toolActivity.map((entry) => {
        const label = entry.type === "read" ? "Inspected" : entry.type === "write" ? "Edited" : entry.type === "patch" ? "Patched" : entry.type === "command" ? "Ran" : "Verified"
        const target = entry.path || entry.command || ""
        const extra = entry.detail ? ` (${entry.detail})` : ""
        return `- ${label} \`${target}\`${extra}`
      })
      toolLog = `### Tool Activity\n${lines.join("\n")}\n`
    }

    // --- Structured Engineering Summary ---
    let summaryBlock = ""
    if (result.changes.length > 0 || result.toolActivity.some((t) => t.type === "verify")) {
      const maxWords = capability.forceSequentialSingleFile ? 180 : 220
      const fileBullets = result.changes
        .map((c, i) => `${i + 1}. \`${c.path}\` — ${c.additions} additions, ${c.deletions} deletions`)
        .join("\n")
      const verifyEntry = result.toolActivity.findLast((t) => t.type === "verify")
      const verifyLine = verifyEntry
        ? `\n### Verification\n\`npx tsc --noEmit\` — exit code ${verifyEntry.detail === "passed" ? "0 (no TypeScript errors)" : "1 (errors found)"}`
        : ""
      const wordCount = `${fileBullets}\n${verifyLine}`.split(/\s+/).length
      const truncated = wordCount > maxWords
      summaryBlock = `
### Summary
${fileBullets || "No files were changed."}
${truncated ? `(summary truncated to stay within ${maxWords} words for compact model)` : ""}${verifyLine}`
    }

    const summary = result.phaseSummaries.length ? `\n${result.phaseSummaries.join("\n")}` : ""
    return [`Thought for ${duration}s`, toolLog, body, summaryBlock, summary].filter(Boolean).join("\n")
  }

  const sendMessage = async (message: any) => {
    const newMessages = [...messages, message]
    setMessages(newMessages)
    setStatus("submitted")
    thinkingStartedAtRef.current = Date.now()
    setThinkingSeconds(0)
    setError(null)
    setLastTelemetry(null)
    localStreamClosedRef.current = false
    localStreamBufferRef.current = ""
    localStreamMessageIdRef.current = null
    newlineRunRef.current = 0
    if (localStreamFrameRef.current !== null) {
      cancelAnimationFrame(localStreamFrameRef.current)
      localStreamFrameRef.current = null
    }
    setPlanSteps((current) => current.map((step, index) => ({ ...step, state: index === 0 ? "running" : "pending" })))

    const runId = ++activeRunIdRef.current
    abortControllerRef.current = new AbortController()
    resetInactivityTimer(runId)
    startHardTurnTimer(runId)

    try {
      const providerKey = selectedModel.startsWith("OpenAI")
        ? "ideaai_openai_api_key"
        : selectedModel.startsWith("Anthropic")
        ? "ideaai_anthropic_api_key"
        : "ideaai_google_api_key"
      const storedApiKey =
        typeof window !== "undefined"
          ? (provider === "BYOK" ? localStorage.getItem(providerKey) : localStorage.getItem("ideaai_api_key")) || ""
          : ""

      if (provider === "Local (Ollama)" && AgentBridge.isElectron()) {
        const currentProject = projects.find((p) => p.name === selectedProject)
        const currentPath = currentProject?.files[0]
        if (!currentPath && !shouldUseLocalFastPath(newMessages)) throw new Error("Please select a workspace folder first.")

        const localResult = await runLocalAgent(currentPath || "", newMessages)
        if (activeRunIdRef.current !== runId) return
        setWorkspaceChanges((current) => [
          ...localResult.changes,
          ...current.filter((item) => !localResult.changes.some((next) => next.path === item.path)),
        ])

        const duration = Math.max(1, Math.round((Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000))
        const responseText = buildAssistantResponse(localResult, duration, selectedModel)
        const seconds = Math.max(0.1, (Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000)
        const tokPerSecond = Math.max(1, Math.round((responseText.length / 4) / seconds))
        finalizeAssistantMessage(responseText, { model: selectedModel, durationSeconds: duration, tokensPerSecond: tokPerSecond })
        setLastTelemetry({ seconds, tokPerSecond, hardware: "local" })
        setStatus("ready")
        if (!localResult.noToolCallsExecuted) {
          setPlanSteps((current) => current.map((step) => ({ ...step, state: "completed" })))
        }
        return
      }

      const isAzureModel =
        provider === "Account" ||
        isAzureFoundryModel(selectedModel)

      // ---- Cloud GPU (Modal, scale-to-zero) via /api/gpu/chat ----
      // Placed before the Azure branch: the GPU model is its own provider and
      // must never fall through to the Foundry or BYOK paths.
      if (isGpuModel) {
        const currentGpuProject = projects.find((p) => p.name === selectedProject)
        const gpuPath = currentGpuProject?.files[0]
        if (!gpuPath) throw new Error("Please select a workspace folder first.")

        const gpuResult = await runGpuAgent(gpuPath, newMessages)
        if (activeRunIdRef.current !== runId) return
        setWorkspaceChanges((current) => [
          ...gpuResult.changes,
          ...current.filter((item) => !gpuResult.changes.some((next) => next.path === item.path)),
        ])
        const gpuDuration = Math.max(1, Math.round((Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000))
        const gpuResponseText = buildAssistantResponse(gpuResult, gpuDuration, selectedModel)
        const gpuSeconds = Math.max(0.1, (Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000)
        const gpuTokPerSecond = Math.max(1, Math.round((gpuResponseText.length / 4) / gpuSeconds))
        finalizeAssistantMessage(gpuResponseText, { model: selectedModel, durationSeconds: gpuDuration, tokensPerSecond: gpuTokPerSecond })
        setLastTelemetry({ seconds: gpuSeconds, tokPerSecond: gpuTokPerSecond, hardware: "cloud-gpu" })
        setStatus("ready")
        setPlanSteps((current) => current.map((step) => ({ ...step, state: "completed" })))
        return
      }

      if (isAzureModel && AgentBridge.isElectron()) {
        const currentProject = projects.find((p) => p.name === selectedProject)
        const currentPath = currentProject?.files[0]
        if (!currentPath) throw new Error("Please select a workspace folder first.")

        const azureResult = await runAzureAgent(currentPath, newMessages, storedApiKey)
        if (activeRunIdRef.current !== runId) return
        setWorkspaceChanges((current) => [
          ...azureResult.changes,
          ...current.filter((item) => !azureResult.changes.some((next) => next.path === item.path)),
        ])
        const duration = Math.max(1, Math.round((Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000))
        const responseText = buildAssistantResponse(azureResult, duration, selectedModel)
        const seconds = Math.max(0.1, (Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000)
        const tokPerSecond = Math.max(1, Math.round((responseText.length / 4) / seconds))
        finalizeAssistantMessage(responseText, { model: selectedModel, durationSeconds: duration, tokensPerSecond: tokPerSecond })
        setLastTelemetry({ seconds, tokPerSecond, hardware: "cloud" })
        setStatus("ready")
        setPlanSteps((current) => current.map((step) => ({ ...step, state: "completed" })))
        return
      }

      // Cloud Azure or Fallback API
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": storedApiKey,
        },
        body: JSON.stringify({
          messages: applyThinkingDepthToMessages(newMessages as any[], thinkingDepth),
          model: selectedModel,
          thinkingDepth,
          max_tokens: thinkingDepthMaxTokens(thinkingDepth),
        }),
        signal: abortControllerRef.current.signal,
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || `Server responded with ${res.status}`)
      }

      const data = await res.json()
      if (activeRunIdRef.current !== runId) return
      const duration = Math.max(1, Math.round((Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000))
      const cloudReply = toAgentModelReply(String(data.response || ""))
      const responseText = buildAssistantResponse(
        { text: String(data.response || ""), applied: [], phaseSummaries: [], changes: [], toolActivity: [], reply: cloudReply.parsed },
        duration,
        selectedModel,
      )
      const seconds = Math.max(0.1, (Date.now() - (thinkingStartedAtRef.current || Date.now())) / 1000)
      const tokPerSecond = Math.max(1, Math.round((String(data.response || "").length / 4) / seconds))
      finalizeAssistantMessage(responseText, { model: selectedModel, durationSeconds: duration, tokensPerSecond: tokPerSecond })
      setLastTelemetry({ seconds, tokPerSecond, hardware: "cloud" })
      setStatus("ready")
      setPlanSteps((current) => current.map((step) => ({ ...step, state: "completed" })))
    } catch (err: any) {
      if (activeRunIdRef.current !== runId) return
      if (err.name === "AbortError") {
        localStreamClosedRef.current = true
        setStatus("ready")
        return
      }
      setError(err)
      setStatus("error")
      setPlanSteps((current) => current.map((step) => ({ ...step, state: "failed" })))
      finalizeAssistantMessage(`**Execution Error:** ${err.message}`, { model: selectedModel })
    } finally {
      clearInactivityTimer()
      clearHardTurnTimer()
      if (activeRunIdRef.current === runId) {
        setPlanSteps((current) => current.map((step) => (step.state === "running" ? { ...step, state: "completed" } : step)))
        setStatus((current) => (current === "submitted" || current === "streaming" ? "ready" : current))
      }
    }
  }

  const handleCustomSubmit = (e?: React.FormEvent, contentOverride?: string) => {
    if (e) e.preventDefault()
    const content = contentOverride ?? localInput
    if (!content.trim() && pastedImages.length === 0 && attachedFiles.length === 0 && workspaceMentions.length === 0) return
    // Guest gate: never run an AI task silently as an unauthenticated user.
    if (requireAuth("run an AI task")) return
    if (!canAttachFiles(workspaceMentions.length + attachedFiles.length, plan)) { requestUpgrade("Free plans can attach up to 2 files per prompt."); return }
    const typedCommand = content.trim().match(/^\/\S+/)?.[0]
    if (typedCommand && requiresProForSlashCommand(typedCommand, plan)) { requestUpgrade(`${typedCommand} is included with Turaen Pro.`); return }

    // Layer 1: Pre-Flight Prompt Guard — analyze before dispatching.
    const currentProject = projects.find((p) => p.name === selectedProject)
    const workspaceName = currentProject?.name || selectedProject || "workspace"
    const readiness = analyzePromptReadiness(content, selectedModel, pastedImages.length > 0 || attachedFiles.length > 0)

    if ((readiness.risk === "medium" || readiness.risk === "high") && !preFlightPrompt) {
      setPreFlightRisk(readiness)
      setPreFlightPrompt(content)
      return // Show inline banner; wait for user to Refine & Send or Send Anyway
    }

    // Clear any pre-flight state and dispatch.
    setPreFlightRisk(null)
    setPreFlightPrompt(null)

    setPlanSteps(makePlan(content.trim() || "Review the attached files and images"))
    setInspectorOpen(true)
    setInspectorTab("plan")

    sendMessage({
      id: createMessageId(),
      role: "user",
      content: [
        content,
        ...workspaceMentions.map((file) => `[Workspace file: ${file.path}]\n${file.content || ""}`),
        ...attachedFiles.map((name) => `[Attached file: ${name}]`),
      ]
        .filter(Boolean)
        .join("\n\n"),
      // Images travel as real vision attachments, not Markdown placeholders, so
      // every transport (Foundry, local Ollama, /api/chat) receives the pixels.
      attachments: pastedImages.length ? pastedImages : undefined,
    })
    setLocalInput("")
    if (textareaRef.current) textareaRef.current.style.height = ""
    setPastedImages([])
    setAttachedFiles([])
    setWorkspaceMentions([])
  }

  /** Refine the flagged prompt and dispatch immediately. */
  const handleRefineAndSend = () => {
    if (!preFlightPrompt) return
    const currentProject = projects.find((p) => p.name === selectedProject)
    const workspaceName = currentProject?.name || selectedProject || "workspace"
    const refined = refinePromptForExecution(preFlightPrompt, workspaceName, selectedModel)
    setPreFlightRisk(null)
    setPreFlightPrompt(null)
    setLocalInput(refined)
    // Set textarea value directly for immediate display
    if (textareaRef.current) {
      textareaRef.current.value = refined
      resizeTextarea(textareaRef.current)
    }
    // Dispatch the refined prompt.
    handleCustomSubmit(undefined, refined)
  }

  /** Send the original flagged prompt unmodified. */
  const handleSendAnyway = () => {
    setPreFlightRisk(null)
    const original = preFlightPrompt ?? ""
    setPreFlightPrompt(null)
    setLocalInput(original)
    // Set textarea value directly for immediate display
    if (textareaRef.current) {
      textareaRef.current.value = original
      resizeTextarea(textareaRef.current)
    }
    handleCustomSubmit(undefined, original)
  }

  /** Dismiss the pre-flight banner without sending. */
  const handleDismissPreFlight = () => {
    setPreFlightRisk(null)
    setPreFlightPrompt(null)
  }

  /** Refine any rough prompt in the composer into an execution-ready spec. */
  const handleRefinePrompt = () => {
    if (!localInput.trim()) return
    const currentProject = projects.find((p) => p.name === selectedProject)
    const workspaceName = currentProject?.name || selectedProject || "workspace"
    const refined = refinePromptForExecution(localInput, workspaceName, selectedModel)
    setLocalInput(refined)
    // Set textarea value directly for immediate display and auto-resize
    if (textareaRef.current) {
      textareaRef.current.value = refined
      resizeTextarea(textareaRef.current)
    }
  }

  const startNewChat = () => {
    stop()
    const nextChatId = `chat-${Date.now()}`
    setActiveChatId(nextChatId)
    setMessages([])
    setLocalInput("")
    localStorage.setItem(CURRENT_CHAT_KEY, "[]")
    localStorage.setItem("ideaai_active_chat", nextChatId)
  }

  const openChat = (session: ChatSession) => {
    stop()
    setActiveChatId(session.id)
    setMessages(normalizeMessages(session.messages))
    setLocalInput("")
    if (session.workspacePath && projects.some((p) => p.name === session.workspacePath)) {
      setSelectedProject(session.workspacePath)
    }
    localStorage.setItem(CURRENT_CHAT_KEY, JSON.stringify(session.messages))
    localStorage.setItem("ideaai_active_chat", session.id)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const activeItems = mentionMode === "mention"
      ? workspaceEntries.filter((entry) => entry.path.toLowerCase().includes(mentionQuery.toLowerCase()))
      : slashCommands.filter((item) => item.command.startsWith(`/${mentionQuery.toLowerCase()}`))
    if (mentionMode && activeItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault()
        setMentionIndex((index) => (index + 1) % activeItems.length)
        return
      }
      if (e.key === "ArrowUp") {
        e.preventDefault()
        setMentionIndex((index) => (index - 1 + activeItems.length) % activeItems.length)
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        setMentionMode(null)
        return
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault()
        if (mentionMode === "mention") void selectWorkspaceMention(activeItems[mentionIndex] as WorkspaceMention)
        else selectSlashCommand(activeItems[mentionIndex] as (typeof slashCommands)[number])
        return
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleCustomSubmit()
    }
  }

  const selectWorkspaceMention = async (entry: WorkspaceMention) => {
    if (entry.isDirectory) return
    if (!workspaceMentions.some((item) => item.path === entry.path) && !canAttachFiles(workspaceMentions.length + attachedFiles.length + 1, plan)) { requestUpgrade("Free plans can attach up to 2 files per prompt."); return }
    const tokenStart = localInput.lastIndexOf("@")
    const nextInput = `${localInput.slice(0, tokenStart)}@${entry.path} `
    setLocalInput(nextInput)
    setMentionMode(null)
    setMentionQuery("")
    setMentionIndex(0)
    const result = workspaceRoot ? await AgentBridge.readFileInWorkspace(workspaceRoot, entry.path) : { success: false }
    setWorkspaceMentions((current) => current.some((item) => item.path === entry.path)
      ? current
      : [...current, { ...entry, content: result.success ? String(result.content || "") : "" }])
    textareaRef.current?.focus()
  }

  const executeGitWorkflow = async (mode: "commit" | "pr", request = "") => {
    if (!workspaceRoot) {
      setError(new Error("Please select a workspace folder first."))
      setStatus("error")
      return
    }
    setStatus("submitted")
    setError(null)
    try {
      let statusResult = await AgentBridge.getGitStatus(workspaceRoot)
      if (!statusResult.success) throw new Error(statusResult.error || "Could not read Git status.")
      let branch = statusResult.branch || "main"
      if (mode === "pr" && (branch === "main" || branch === "master" || branch === "detached")) {
        const branchPrefix = /\b(fix|bug|error)\b/i.test(request) ? "fix" : /\b(refactor|cleanup)\b/i.test(request) ? "refactor" : "feat"
        const branchResult = await AgentBridge.createGitBranch(workspaceRoot, `turaen/${branchPrefix}-${Date.now()}`)
        if (!branchResult.success) throw new Error(branchResult.error || "Could not create a Pull Request branch.")
        branch = branchResult.branch
      }
      const diffResult = await AgentBridge.getGitDiff(workspaceRoot)
      const hasChanges = Boolean(statusResult.dirty || diffResult.diff?.trim())
      const prefix = /\b(fix|bug|error)\b/i.test(request) ? "fix" : /\b(refactor|cleanup)\b/i.test(request) ? "refactor" : "feat"
      const subject = request.replace(/^\/(commit|pr)\b/i, "").replace(/\s+/g, " ").trim().slice(0, 72) || (mode === "pr" ? "ship workspace changes" : "update workspace")
      const commitMessage = `${prefix}: ${subject}`
      let commitResult: any = { success: true, hash: "", message: commitMessage }
      if (hasChanges) {
        commitResult = await AgentBridge.commitGit(workspaceRoot, commitMessage)
        if (!commitResult.success) throw new Error(commitResult.error || "Could not create the Git commit.")
      }
      const pushResult = await AgentBridge.pushGit(workspaceRoot, branch)
      if (!pushResult.success) throw new Error(pushResult.error || "Could not push the Git branch.")
       let response = `Committed **${commitMessage}**${commitResult.hash ? ` (${commitResult.hash})` : ""} and pushed \`${branch}\`.`
      if (mode === "pr") {
        const prResult = await AgentBridge.createGitHubPullRequest(workspaceRoot, { title: commitMessage, body: `## Summary\n\n${commitMessage}\n\nCreated by Turaen from the desktop workspace.`, head: branch, base: "main" })
        if (!prResult.success) throw new Error(prResult.error || "Could not open the Pull Request.")
        setGitPullRequestUrl(prResult.url)
        response += `\n\n[Open Pull Request #${prResult.number}](${prResult.url})`
      }
      statusResult = await AgentBridge.getGitStatus(workspaceRoot)
      setGitStatus(statusResult)
      setGitBranch(statusResult.branch || branch)
      setInspectorOpen(true)
      setInspectorTab("changes")
      setMessages((current) => [...current, { id: createMessageId(), role: "assistant", content: response }])
      setStatus("ready")
    } catch (workflowError) {
      const message = workflowError instanceof Error ? workflowError.message : "Git workflow failed."
      setError(new Error(message))
      setMessages((current) => [...current, { id: createMessageId(), role: "assistant", content: `**Git Error:** ${message}` }])
      setStatus("error")
      setPlanSteps((current) => current.map((step) => ({ ...step, state: "failed" })))
    }
  }

  const selectSlashCommand = (item: (typeof slashCommands)[number]) => {
    if (requiresProForSlashCommand(item.command, plan)) { requestUpgrade(`${item.command} is included with Turaen Pro.`); return }
    if (item.command === "/commit" || item.command === "/pr") {
      setLocalInput("")
      setMentionMode(null)
      void executeGitWorkflow(item.command.slice(1) as "commit" | "pr", item.command)
      return
    }
    if (item.command === "/clear") {
      startNewChat()
      setMentionMode(null)
      return
    }
    if (item.command === "/nightshift") {
      setNightShiftOpen(true)
      setMentionMode(null)
      return
    }
    const lineStart = Math.max(localInput.lastIndexOf("\n"), localInput.lastIndexOf(" ")) + 1
    setLocalInput(`${localInput.slice(0, lineStart)}${item.command} `)
    setMentionMode(null)
    setMentionQuery("")
    setMentionIndex(0)
    textareaRef.current?.focus()
  }

  const resizeTextarea = useCallback((element: HTMLTextAreaElement | null) => {
    if (!element) return
    element.style.height = "0px"
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`
  }, [])

  useEffect(() => {
    resizeTextarea(textareaRef.current)
  }, [localInput, resizeTextarea])

  const handleComposerChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value
    setLocalInput(value)
    resizeTextarea(event.currentTarget)
    const cursor = event.target.selectionStart
    const beforeCursor = value.slice(0, cursor)
    const mentionMatch = /(?:^|\s)@([^\s]*)$/.exec(beforeCursor)
    const commandMatch = /(?:^|\s)\/([^\s]*)$/.exec(beforeCursor)
    if (mentionMatch) {
      setMentionMode("mention")
      setMentionQuery(mentionMatch[1])
      setMentionIndex(0)
    } else if (commandMatch) {
      setMentionMode("command")
      setMentionQuery(commandMatch[1])
      setMentionIndex(0)
    } else {
      setMentionMode(null)
    }
  }

  const handleFolderSelect = async () => {
    try {
      if (AgentBridge.isElectron()) {
        const result = await AgentBridge.selectDirectory()
        if (result.success && result.path) {
          if (editingProject) {
            setDraftProjectFolders((current) =>
              current.includes(result.path!) ? current : [...current, result.path!]
            )
            return
          }
          const folderName = result.path.split(/[/\\]/).pop() || result.path
          const newProject: Project = {
            id: createMessageId(),
            name: folderName,
            files: [result.path],
            time: "Just now",
          }
          setProjects((prev) => [...prev.filter((p) => p.name !== folderName), newProject])
          setSelectedProject(newProject.name)
        }
      } else if ("showDirectoryPicker" in window) {
        const directoryHandle = await (window as any).showDirectoryPicker({ mode: "read" })
        const newProject: Project = {
            id: createMessageId(),
          name: directoryHandle.name,
          files: [],
          time: "Just now",
        }
        setProjects((prev) => [...prev.filter((p) => p.name !== directoryHandle.name), newProject])
        setSelectedProject(newProject.name)
      } else {
        folderInputRef.current?.click()
      }
    } catch (err) {
      console.log("Folder selection cancelled", err)
    }
  }

  const handleFolderFallback = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const folderName = file.webkitRelativePath.split(/[\\/]/)[0] || file.name
    const project: Project = { id: Date.now().toString(), name: folderName, files: [], time: "Just now" }
    setProjects((previous) => [...previous.filter((item) => item.name !== folderName), project])
    setSelectedProject(folderName)
    event.target.value = ""
  }

  const openProjectEditor = (project: Project) => {
    setEditingProject(project)
    setDraftProjectName(project.name)
    setDraftProjectFolders(project.files)
  }

  const saveProjectEditor = () => {
    if (!editingProject) return
    const name = draftProjectName.trim() || editingProject.name
    setProjects((current) =>
      current.map((project) => (project.id === editingProject.id ? { ...project, name, files: draftProjectFolders } : project))
    )
    if (selectedProject === editingProject.name) setSelectedProject(name)
    setEditingProject(null)
  }

  // Model Choices with Auto-Discovery of Local Models (References 4 & 5)
  const defaultLocalModelChoices: ModelChoice[] = [
    { value: "Local (Ollama)::qwen2.5-coder:3b", label: "qwen2.5-coder:3b", provider: "Local", detail: "3B lightweight · Local Engine", badge: "Free" },
    { value: "Local (Ollama)::qwen3:8b", label: "qwen3:8b", provider: "Local", detail: "8B parameters · Local Engine", badge: "PRO" },
    { value: "Local (Ollama)::qwen2.5-coder:7b", label: "qwen2.5-coder:7b", provider: "Local", detail: "7B code specialist · Local Engine", badge: "PRO" },
    { value: "Local (Ollama)::llama3.2:3b", label: "llama3.2:3b", provider: "Local", detail: "3B lightweight · Local Engine", badge: "Local" },
  ]

  const discoveredLocalChoices: ModelChoice[] = installedLocalModels.map((m) => ({
    value: `Local (Ollama)::${m.name}`,
    label: m.name,
    provider: "Local",
    detail: `${(m.sizeBytes / 1024 ** 3).toFixed(1)} GB · Ollama`,
    badge: "Installed",
    installed: true,
  }))

  const combinedLocalChoices: ModelChoice[] = [
    ...discoveredLocalChoices,
    ...defaultLocalModelChoices
      .filter((def) => !discoveredLocalChoices.some((disc) => disc.label === def.label))
      .map((def) => ({ ...def, unavailable: installedLocalModels.length > 0 })),
  ]

  const providerModelOptions: ModelChoice[] = [
    ...combinedLocalChoices,
    {
      value: `Account::${ALLOWED_CLOUD_MODEL_LABEL}`,
      label: ALLOWED_CLOUD_MODEL_LABEL,
      provider: "Cloud",
      detail: `${AZURE_FOUNDRY_PARAMETER_COUNT} · 1M context · Azure AI Foundry`,
      badge: "PRO",
    },
    {
      value: `${GPU_PROVIDER_KEY}::${GPU_MODEL_LABEL}`,
      label: GPU_MODEL_LABEL,
      provider: "Cloud GPU",
      detail: "32B · self-hosted GPU · scale-to-zero · 2x Pay-As-You-Go",
      badge: "PRO",
    },
    { value: "BYOK::OpenAI GPT-4.1", label: "GPT-4.1", provider: "OpenAI", detail: "Bring your own API key", badge: "PRO" },
    { value: "BYOK::Anthropic Claude", label: "Claude", provider: "Anthropic", detail: "Bring your own API key", badge: "PRO" },
  ]

  const currentProviderModel = `${provider}::${selectedModel}`
  /** True when the active selection routes through the on-demand Cloud GPU. */
  const isGpuModel = provider === GPU_PROVIDER_KEY || selectedModel === GPU_MODEL_LABEL
  /**
   * The Get Started gate is shown to guest users when they attempt a gated
   * action (run an AI task, upgrade/purchase a plan, or pay an invoice). The
   * local-dev entitlement bypasses the gate entirely.
   */
  const showAuthGate = Boolean(authGateReason) && !authLoading && !isAuthenticated && !plan.localEntitlement
  /** Pro Plan GPU usage percentage shown in the sidebar meter. */
  const gpuUsagePercentValue = plan.localEntitlement
    ? 100
    : gpuUsage.usagePercent ||
      (gpuUsage.remainingQuota !== null
        ? Math.min(100, Math.max(0, Math.round(((3600 - gpuUsage.remainingQuota) / 3600) * 100)))
        : 0)

  const selectProviderModel = (value: string) => {
    const separator = value.indexOf("::")
    const nextProvider = value.slice(0, separator)
    const nextModel = value.slice(separator + 2)
    if (requiresProForModel(nextProvider, nextModel, plan)) { requestUpgrade(nextProvider === "BYOK" ? "BYOK cloud providers are included with Turaen Pro." : "This model is a Pro model."); return }
    setProvider(nextProvider)
    setSelectedModel(nextModel)
    if (nextProvider === "Local (Ollama)") void localModelsBridge.load(nextModel)
  }

  const copyResponse = async (message: ChatMessage) => {
    const clean = message.role === "assistant" ? sanitizeAgentChatContent(message.content).content : message.content
    await navigator.clipboard.writeText(clean)
    setCopiedMessageId(message.id)
    window.setTimeout(() => setCopiedMessageId((current) => current === message.id ? null : current), 1600)
  }

  const recordFeedback = async (message: ChatMessage, rating: FeedbackRating, messageIndex: number) => {
    setFeedbackByMessage((current) => ({ ...current, [message.id]: rating }))
    const prompt = [...messages.slice(0, messageIndex)].reverse().find((item) => item.role === "user")
    try {
      await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: message.id,
          conversationId: activeChatId,
          rating,
          model: selectedModel,
          brandContext: activeBrand,
          promptSnippet: String(prompt?.content || "").slice(0, 500),
          responseSnippet: (message.role === "assistant" ? sanitizeAgentChatContent(message.content).content : message.content).slice(0, 1000),
          timestamp: new Date().toISOString(),
        }),
      })
    } catch { /* Feedback remains visually selected if the network is offline. */ }
  }

  const userTurns = messages.filter((message) => message.role === "user")
  const scrollToTurn = (messageId: string) => messageRefs.current[messageId]?.scrollIntoView({ behavior: "smooth", block: "center" })

  // Grouped Projects Tree with Sessions
  const groupedWorkspaces = projects.map((p) => ({
    project: p,
    sessions: chatSessions.filter((s) => s.workspacePath === p.name),
  }))

  const unassignedSessions = chatSessions.filter(
    (s) => !s.workspacePath || !projects.some((p) => p.name === s.workspacePath)
  )

  const renderComposer = () => (
    <>
      {error && /Ollama|local AI/i.test(error.message) && <div role="alert" className="mx-auto mb-3 flex w-full max-w-3xl items-center gap-3 rounded-2xl border border-[#e5e7eb] bg-[#f8f9fa] px-4 py-3 text-xs text-[#4b5563]"><span className="min-w-0 flex-1">{error.message}</span>{/ECONNREFUSED|timed out|Could not connect|did not become ready/i.test(error.message) && <button type="button" onClick={() => void startOllama()} disabled={startingOllama} className="turaen-action-pill shrink-0 rounded-full px-3 py-1.5 font-medium disabled:opacity-50">{startingOllama ? "Starting…" : "Start Ollama"}</button>}{/not found|not installed|executable/i.test(error.message) && <><button type="button" onClick={() => void browseOllama()} className="shrink-0 rounded-full border border-[#e5e7eb] px-3 py-1.5 font-medium">Browse…</button><button type="button" onClick={() => void installOllama()} disabled={installingOllama} className="turaen-action-pill shrink-0 rounded-full px-3 py-1.5 font-medium disabled:opacity-50">{installingOllama ? "Installing…" : "Install Ollama"}</button></>}{/model.*(not found|missing)|pull/i.test(error.message) ? <button type="button" onClick={() => void pullOllamaModel()} className="turaen-action-pill shrink-0 rounded-full px-3 py-1.5 font-medium">Pull Model</button> : !/ECONNREFUSED|timed out|Could not connect|did not become ready|not found|not installed|executable/i.test(error.message) && <button type="button" onClick={retryOllama} className="shrink-0 rounded-full border border-[#e5e7eb] px-3 py-1.5 font-medium">Retry</button>}</div>}
      {preFlightRisk && preFlightPrompt && (
        <div className="mx-auto mb-3 flex w-full max-w-3xl items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-[#92400e] font-medium leading-5">{preFlightRisk.reasons[0]}</p>
            {preFlightRisk.reasons.length > 1 && (
              <p className="mt-1 text-[10px] text-[#92400e]/80 leading-4">{preFlightRisk.reasons.slice(1).join(" ")}</p>
            )}
          </div>
          <div className="flex items-start gap-1 shrink-0">
            <button type="button" onClick={handleRefineAndSend} className="turaen-action-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium">Refine &amp; Send</button>
            <button type="button" onClick={handleSendAnyway} className="turaen-hover-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium border border-[#e5e7eb] bg-white text-[#4b5563]">Send Anyway</button>
            <button type="button" onClick={handleDismissPreFlight} className="ml-1 shrink-0 rounded-full p-1 text-[#92400e] hover:bg-amber-100">×</button>
          </div>
        </div>
      )}
      {terminalVisible && (
        <div className="mx-auto mb-3 w-full max-w-3xl">
          <IntegratedTerminalPanel
            cwd={workspaceRoot || undefined}
            workspaceRoot={workspaceRoot || undefined}
            shell={terminalShell}
            fontSize={terminalFontSize}
            onClose={() => setTerminalVisible(false)}
          />
        </div>
      )}

      {/* Two-tier composer: context bar (rs) above the translucent input card. */}
      <div className="turaen-context-bar mx-auto flex w-full max-w-3xl min-w-0 items-center gap-1.5 px-3 py-1.5 text-[11px] text-[#6b7280]">
        <button
          type="button"
          onClick={handleFolderSelect}
          title={workspaceRoot || "Choose project folder"}
          className="inline-flex max-w-[38%] min-w-0 h-[26px] items-center gap-1.5 truncate rounded-lg px-2 py-1 text-[#6b7280] transition-colors hover:bg-[#e5e7eb]/60"
        >
          <FolderOpen size={13} className="shrink-0 text-[#6b7280]" strokeWidth={1.5} />
          <span className="truncate font-medium text-[#111827]">
            {selectedProject || "Choose folder"}
          </span>
        </button>
        <span className="inline-flex shrink-0 h-[26px] items-center gap-1.5 rounded-lg px-2 py-1 text-[#6b7280] transition-colors hover:bg-[#e5e7eb]/60">
          <GitBranchIcon size={12} className="text-[#6b7280]" strokeWidth={1.5} />
          <span className="font-medium text-[#111827]">{gitBranch}</span>
        </span>
        {gitStatus?.repository?.name && <span className="inline-flex min-w-0 max-w-[28%] items-center gap-1.5 truncate rounded-lg px-2 py-1 text-[#6b7280]" title={gitStatus.repository.fullName}>
          <span className="truncate font-medium text-[#111827]">{gitStatus.repository.name}</span>
          {(gitStatus.ahead || gitStatus.behind) ? <span className="shrink-0 text-[10px] text-[#9ca3af]">↑{gitStatus.ahead || 0} ↓{gitStatus.behind || 0}</span> : <span className="shrink-0 text-[10px] text-emerald-600">synced</span>}
        </span>}

        <button
          type="button"
          onClick={() => setTerminalVisible((visible) => !visible)}
          aria-expanded={terminalVisible}
          className={`ml-auto inline-flex shrink-0 h-[26px] items-center gap-1.5 rounded-lg px-3 py-1 border transition-colors ${
            terminalVisible
              ? "bg-[#111827] text-[#ffffff] border-[#111827] font-medium"
              : "bg-white text-[#6b7280] border-[#e5e7eb] hover:bg-[#f1f3f5] hover:text-[#111827]"
          }`}
        >
          <TerminalIcon className="h-3.5 w-3.5" />
          <span>Terminal</span>
        </button>
      </div>

      {/* Translucent composer card (tiered under the context bar above). */}
      <div
        className="ideaai-composer turaen-composer-card turaen-composer-tiered relative mx-auto w-full max-w-3xl min-w-0 overflow-visible"
        onDragOver={(event) => { if (event.dataTransfer?.types?.includes("Files")) event.preventDefault() }}
        onDrop={handleComposerDrop}
      >
        {(pastedImages.length > 0 || attachedFiles.length > 0 || workspaceMentions.length > 0) && (
          <div className="flex min-w-0 flex-wrap gap-2 px-4 pt-3">
            {pastedImages.map((image, index) => (
              <div key={`image-${index}`} className="relative" title={image.name || `Attached image ${index + 1}`}>
                <img src={image.dataUrl} alt={image.name || "Attached preview"} className="h-12 w-12 rounded-[12px] border border-[#e5e7eb] object-cover" />
                <button
                  type="button"
                  onClick={() => setPastedImages((items) => items.filter((_, itemIndex) => itemIndex !== index))}
                  aria-label="Remove image"
                  className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-[#111827] text-white text-xs shadow-sm"
                >
                  ×
                </button>
              </div>
            ))}
            {attachedFiles.map((name, index) => (
              <button
                type="button"
                key={`${name}-${index}`}
                onClick={() => setAttachedFiles((items) => items.filter((_, itemIndex) => itemIndex !== index))}
                className="max-w-full truncate rounded-full border border-[#e5e7eb] bg-[#f1f3f5] px-3 py-1 text-xs text-[#4b5563]"
              >
                {name} ×
              </button>
            ))}
            {workspaceMentions.map((file) => (
              <button
                type="button"
                key={file.path}
                onClick={() => setWorkspaceMentions((items) => items.filter((item) => item.path !== file.path))}
                className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-[#e5e7eb] bg-[#f1f3f5] px-3 py-1 text-xs text-[#4b5563]"
                title={file.path}
              >
                <Code2 size={12} className="shrink-0" strokeWidth={1.5} />
                <span className="truncate">@{file.path}</span>
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={localInput}
          onChange={handleComposerChange}
          onPaste={handleImagePaste}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything, @ to mention, / for actions"
          className="block min-h-[88px] max-h-[160px] w-full min-w-0 resize-none overflow-y-auto bg-transparent px-5 py-4 text-sm leading-6 text-[#111827] outline-none transition-[height] duration-150 ease-out placeholder:text-[#9ca3af]"
        />

        {mentionMode && (
          <div className="absolute bottom-[92px] left-3 z-30 max-h-64 w-[min(92%,520px)] overflow-y-auto rounded-2xl border border-[#e5e7eb] bg-white p-1 shadow-2xl">
            {mentionMode === "mention" ? (
              workspaceEntries.filter((entry) => entry.path.toLowerCase().includes(mentionQuery.toLowerCase())).map((entry, index) => (
                <button key={entry.path} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => void selectWorkspaceMention(entry)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${index === mentionIndex ? "bg-[#f1f3f5]" : "hover:bg-[#f8f9fa]"}`}>
                  <span className="text-xs text-[#9ca3af]">{entry.isDirectory ? "DIR" : "FILE"}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-[#111827]">{entry.path}</span>
                </button>
              ))
            ) : (
              slashCommands.filter((item) => item.command.startsWith(`/${mentionQuery.toLowerCase()}`)).map((item, index) => {
                const Icon = item.icon
                return <button key={item.command} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => selectSlashCommand(item)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${index === mentionIndex ? "bg-[#f1f3f5]" : "hover:bg-[#f8f9fa]"}`}><Icon size={15} className="text-[#6b7280]" strokeWidth={1.5} /><span className="min-w-0"><span className="block text-sm text-[#111827]">{item.command}</span><span className="block truncate text-xs text-[#9ca3af]">{item.description}</span></span></button>
              })
            )}
          </div>
        )}

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-3 pb-3 pt-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => attachmentInputRef.current?.click()}
              title="Attach images or files"
              aria-label="Attach images or files"
              className="turaen-hover-pill grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#6b7280] transition-colors hover:text-[#111827]"
            >
              <PlusIcon className="h-4 w-4" />
            </button>
            <ProviderModelPicker
              value={
                providerModelOptions.some((item) => item.value === currentProviderModel)
                  ? currentProviderModel
                  : "Local (Ollama)::qwen2.5-coder:3b"
              }
              choices={providerModelOptions}
              isCloud={provider !== "Local (Ollama)"}
              thinkingDepth={thinkingDepth}
              onSelectThinkingDepth={selectThinkingDepth}
              onChange={selectProviderModel}
              onOpenManageModels={() => {
                setSettingsTab("provider-local")
                setIsSettingsOpen(true)
              }}
            />
          </div>

          <div className="ml-auto flex min-w-0 max-w-full items-center gap-2">
            <div className="relative">
              <button type="button" onClick={() => setApprovalMenuOpen((open) => !open)} aria-expanded={approvalMenuOpen} className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition-colors ${approvalMode === APPROVAL_AUTONOMY ? "text-amber-600" : "text-[#6b7280] hover:text-[#111827]"}`}>
                {approvalMode === APPROVAL_MANUAL ? <Hand size={12} strokeWidth={1.5} /> : approvalMode === APPROVAL_AUTONOMY ? <ShieldAlert size={12} strokeWidth={1.5} /> : <ShieldCheck size={12} strokeWidth={1.5} />}
                <span>{approvalMode}</span>
              </button>
              {approvalMenuOpen && <div className="absolute bottom-9 right-0 z-40 w-72 overflow-hidden rounded-2xl border border-[#e5e7eb] bg-white p-1.5 shadow-2xl">
                {[
                  { mode: APPROVAL_MANUAL, icon: Hand, label: APPROVAL_MANUAL, detail: "Ask before editing files or running terminal commands" },
                  { mode: APPROVAL_GUARD, icon: ShieldCheck, label: APPROVAL_GUARD, detail: "Auto-approve safe workspace actions; ask only for high-impact operations" },
                  { mode: APPROVAL_AUTONOMY, icon: ShieldAlert, label: APPROVAL_AUTONOMY, detail: "Direct terminal and file execution without confirmation prompts" },
                ].map((item) => { const Icon = item.icon; return <button key={item.mode} type="button" onClick={() => setExecutionMode(item.mode)} className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors turaen-hover-pill ${approvalMode === item.mode ? "bg-[#f1f3f5]" : ""}`}><Icon size={16} className={`mt-0.5 shrink-0 ${item.mode === APPROVAL_AUTONOMY ? "text-amber-500" : "text-[#6b7280]"}`} strokeWidth={1.5} /><span><span className={`block text-xs font-medium ${item.mode === APPROVAL_AUTONOMY ? "text-amber-600" : "text-[#111827]"}`}>{item.label}</span><span className="mt-0.5 block text-[10px] leading-4 text-[#9ca3af]">{item.detail}</span></span></button> })}
              </div>}
            </div>
            {/* Generous open space separates the autonomy control from the send button. */}
            <span aria-hidden="true" className="hidden h-4 w-10 sm:block" />
            <button
              type="button"
              onClick={handleCustomSubmit}
              disabled={
                !localInput.trim() &&
                pastedImages.length === 0 &&
                attachedFiles.length === 0 &&
                workspaceMentions.length === 0 &&
                status !== "submitted"
              }
              aria-label={status === "submitted" ? "Stop response" : "Send message"}
              className="turaen-action-pill grid h-9 w-9 shrink-0 place-items-center rounded-full transition-transform active:scale-95 disabled:opacity-30"
            >
              <ArrowUpIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </>
  )

  // Never render an empty assistant turn (created by an older stream race).
  const renderedMessages = useMemo(
    () => messages.filter((message) => message.role !== "assistant" || sanitizeAgentChatContent(message.content).content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim().length > 0),
    [messages],
  )

  return (
    <div
      data-research-lab
      className="turaen-shell relative h-screen w-full px-2 pb-2 pt-3 sm:px-3 sm:pb-3 sm:pt-4"
    >
      <div className="turaen-interface ideaai-workspace-frame flex h-full w-full select-none flex-col overflow-hidden rounded-2xl border border-[var(--turaen-hairline)]">
      <input type="file" ref={folderInputRef} onChange={handleFolderFallback} className="hidden" />
      <input
        type="file"
        ref={attachmentInputRef}
        accept="image/*,.pdf,.txt,.md,.ts,.tsx,.js,.jsx,.json"
        multiple
        onChange={handleAttachmentChange}
        className="hidden"
      />

      <DesktopTitlebar
        projectName={selectedProject}
        inspectorOpen={inspectorOpen}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        onToggleInspector={() => setInspectorOpen((open) => !open)}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        isPro={isPro(plan)}
      />

      <div className="ideaai-workspace-frame relative flex min-h-0 flex-1">
        {/* ========================================================= */}
        {/* SINGLE MINIMALIST LEFT SIDEBAR                            */}
        {/* ========================================================= */}
        {sidebarOpen && (
          <aside className="ideaai-sidebar flex w-[268px] shrink-0 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-4 pt-6">
              {/* Header / Brand */}
              <div className="flex items-center justify-between px-2">
                <button type="button" onClick={startNewChat} className="flex items-center gap-2.5">
                  <IdeaAILogo className="h-5 w-5" />
                  <span className="text-[13px] font-semibold tracking-tight text-[#111827]">
                    Turaen
                  </span>
                </button>
                <button type="button" onClick={() => setSidebarOpen(false)} className="turaen-collapse turaen-hover-pill grid h-7 w-7 place-items-center rounded-lg text-[#9ca3af] transition-colors hover:text-[#111827]" aria-label="Collapse sidebar" title="Collapse sidebar">
                  <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2.5" y="3" width="15" height="14" rx="3"/><path d="M7 3v14"/><path d="M13.5 8.5 11 10l2.5 1.5"/></svg>
                </button>
              </div>

              {/* Primary Nav Actions */}
              <div className="space-y-0.5">
                {/* + New Session Button: crisp bordered white pill. */}
                <button
                  type="button"
                  onClick={startNewChat}
                  className="turaen-hover-pill flex h-[38px] w-full items-center gap-2 rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-4 text-button-token font-medium text-[#111827] transition-colors"
                >
                  <PlusIcon className="h-4 w-4" />
                  <span>New Session</span>
                </button>

                {/* Plans */}
                <button
                  type="button"
                  onClick={() => { setSettingsTab("provider-account"); setIsSettingsOpen(true) }}
                  title={plan.localEntitlement ? "Local development entitlement · unlimited usage" : undefined}
                  className="turaen-nav-item turaen-hover-pill flex h-[34px] w-full items-center gap-2.5 rounded-lg px-3 text-[13px] font-medium text-[#4b5563] transition-colors hover:text-[#111827]"
                >
                  <BriefcaseBusiness className="h-4 w-4 text-[#4b5563]" strokeWidth={1.5} />
                  <span className="flex-1 text-left">Plans</span>
                  <span className="rounded-full border border-[#e5e7eb] bg-[#f1f3f5] px-2 py-0.5 text-[10px] font-medium text-[#6b7280]">{isPro(plan) ? "Pro" : "Free"}</span>
                </button>

                {/* Night Shift */}
                <button
                  type="button"
                  onClick={() => setNightShiftOpen(true)}
                  className="turaen-nav-item turaen-hover-pill flex h-[34px] w-full items-center gap-2.5 rounded-lg px-3 text-[13px] font-medium text-[#4b5563] transition-colors hover:text-[#111827]"
                >
                  <Moon className="h-4 w-4 text-[#4b5563]" strokeWidth={1.5} />
                  <span className="flex-1 text-left">Night Shift</span>
                  <span className="rounded-full border border-[#e5e7eb] bg-[#f1f3f5] px-2 py-0.5 text-[10px] font-medium text-[#6b7280]">
                    Local
                  </span>
                </button>

                {/* Skills */}
                <button
                  type="button"
                  onClick={() => setSkillsModalOpen(true)}
                  className="turaen-nav-item turaen-hover-pill flex h-[34px] w-full items-center gap-2.5 rounded-lg px-3 text-[13px] font-medium text-[#4b5563] transition-colors hover:text-[#111827]"
                >
                  <Sparkles className="h-4 w-4 text-[#4b5563]" strokeWidth={1.5} />
                  <span className="flex-1 text-left">Skills</span>
                  <span className="rounded-full border border-[#e5e7eb] bg-[#f1f3f5] px-2 py-0.5 text-[10px] font-medium text-[#6b7280]">
                    Zero-Egress
                  </span>
                </button>
              </div>

              {/* Grouped Projects Tree */}
              <section className="space-y-2">
                <div className="flex items-center justify-between px-2">
                  <h2 className="turaen-section-label text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9ca3af]">
                    Projects
                  </h2>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const project = projects.find((item) => item.name === selectedProject)
                        if (project) openProjectEditor(project)
                      }}
                      disabled={!projects.length}
                      aria-label="Edit project"
                      title="Edit project"
                      className="turaen-hover-pill grid h-6 w-6 place-items-center rounded-lg text-[#9ca3af] hover:text-[#111827] disabled:opacity-30"
                    >
                      ···
                    </button>
                    <button
                      type="button"
                      onClick={handleFolderSelect}
                      aria-label="Add project folder"
                      title="Add folder"
                      className="turaen-hover-pill grid h-6 w-6 place-items-center rounded-lg text-[#9ca3af] hover:text-[#111827]"
                    >
                      <PlusIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {projects.length === 0 ? (
                    <p className="px-2 text-xs text-[#9ca3af]">
                      Select a workspace to start.
                    </p>
                  ) : (
                    groupedWorkspaces.map(({ project, sessions }) => {
                      const isSelected = selectedProject === project.name
                      return (
                        <div key={project.id} className="space-y-1">
                          <div
                            className={`group flex items-center justify-between rounded-lg px-2.5 py-1.5 transition-colors ${
                              isSelected
                                ? "bg-[#f1f3f5] text-[#111827]"
                                : "text-[#4b5563] turaen-hover-pill"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedProject(project.name)}
                              className="flex items-center gap-2 truncate text-left text-xs font-medium"
                            >
                              <FolderOpen size={13} className="shrink-0 text-[#6b7280]" strokeWidth={1.5} />
                              <span className="truncate">{project.name}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openProjectEditor(project)}
                              className="text-[10px] text-[#c4c9d1] opacity-0 group-hover:opacity-100 hover:text-[#111827]"
                            >
                              ···
                            </button>
                          </div>

                          {/* Nested sessions under active project */}
                          {isSelected && sessions.length > 0 && (
                            <div className="ml-4 space-y-0.5 border-l border-[#e5e7eb] pl-2">
                              {sessions.slice(0, 5).map((session) => (
                                <button
                                  key={session.id}
                                  type="button"
                                  onClick={() => openChat(session)}
                                  className={`flex w-full items-center justify-between truncate rounded-md px-2 py-1 text-left text-[11px] transition-colors ${
                                    activeChatId === session.id
                                      ? "bg-[#f1f3f5] font-medium text-[#111827]"
                                      : "text-[#6b7280] hover:bg-[#f1f3f5] hover:text-[#111827]"
                                  }`}
                                >
                                  <span className="truncate">{session.title}</span>
                                  <span className="shrink-0 text-[10px] tabular-nums text-[#9ca3af]">
                                    {formatRelativeTimestamp(session.updatedAt)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              </section>

              {/* Recent Sessions */}
              {unassignedSessions.length > 0 && (
                <section className="space-y-2">
                  <h2 className="turaen-section-label px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9ca3af]">
                    Recent
                  </h2>
                  <div className="space-y-0.5">
                    {unassignedSessions.slice(0, 10).map((session) => (
                      <button
                        key={session.id}
                        type="button"
                        onClick={() => openChat(session)}
                        className={`flex w-full items-center justify-between truncate rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                          activeChatId === session.id
                            ? "bg-[#f1f3f5] font-medium text-[#111827]"
                            : "text-[#6b7280] hover:bg-[#f1f3f5] hover:text-[#111827]"
                        }`}
                      >
                        <span className="truncate">{session.title}</span>
                        <span className="shrink-0 text-[10px] tabular-nums text-[#9ca3af]">
                          {formatRelativeTimestamp(session.updatedAt)}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>

            {/* Sidebar Footer: Pro Plan GPU billing (quota %, invoice, lock) */}
            <div className="ideaai-sidebar border-t border-[#e5e7eb] p-3 space-y-1">
              {gpuUsage.locked && (
                <div role="alert" className="turaen-billing-locked mb-2 rounded-xl border border-[#f0c9c9] bg-[#fdf5f5] p-3">
                  <p className="text-[11px] font-semibold text-[#a12626]">Cloud GPU paused</p>
                  <p className="mt-1 text-[10px] leading-4 text-[#8a5a5a]">
                    Invoice <span className="font-medium">{gpuUsage.dueInvoice?.invoiceId ?? "—"}</span> for{" "}
                    <span className="font-medium tabular-nums">${Number(gpuUsage.dueInvoice?.amountUsd ?? 0).toFixed(2)}</span> is overdue
                    {gpuUsage.dueInvoice?.dueDate ? ` (due ${new Date(gpuUsage.dueInvoice.dueDate).toLocaleDateString()})` : ""}.
                  </p>
                  <button
                    type="button"
                    onClick={() => void payGpuInvoice()}
                    disabled={gpuPaying}
                    className="turaen-action-pill mt-2 inline-flex h-[28px] items-center gap-1.5 rounded-full px-3 text-[11px] font-medium transition-opacity disabled:opacity-50"
                  >
                    {gpuPaying ? "Paying…" : "Pay Invoice"}
                  </button>
                </div>
              )}

              <div
                className="turaen-usage-block w-full rounded-xl border border-[#e5e7eb] bg-[#f8f9fa] p-3 text-left"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#111827]">{isPro(plan) ? "Pro Plan" : "Free Plan"}</span>
                  <span className="text-[10px] tabular-nums text-[#9ca3af]">
                    {plan.localEntitlement ? "Usage ∞" : `Usage ${gpuUsagePercentValue}%`}
                  </span>
                </div>
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#e5e7eb]">
                  <span className="block h-full rounded-full bg-[#111827]" style={{ width: `${gpuUsagePercentValue}%` }} />
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px] tabular-nums text-[#9ca3af]">
                  <span>Cloud GPU</span>
                  <span>
                    {plan.localEntitlement
                      ? "unlimited"
                      : gpuUsage.remainingCredits > 0
                      ? `PAYG $${gpuUsage.remainingCredits.toFixed(2)}`
                      : `${Math.max(0, Math.round(gpuUsage.remainingQuota ?? 0))}s left`}
                  </span>
                </div>
                {/* Self-hosted provenance: which model/GPU actually runs the job. */}
                <div className="mt-1.5 flex items-center justify-between border-t border-[#e5e7eb] pt-1.5 text-[10px]">
                  <span className="text-[#9ca3af]">Runs on</span>
                  <span className="max-w-[62%] truncate text-right text-[#6b7280]" title={`${gpuUsage.servedModel ?? "self-hosted GPU"} · ${gpuUsage.gpuType ?? "on-demand"}`}>
                    {gpuUsage.configured
                      ? `${gpuUsage.servedModel ?? "self-hosted"} · ${gpuUsage.gpuType ?? "on-demand"}`
                      : "not configured"}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px]">
                  <span className="text-[#9ca3af]">Isolation</span>
                  <span className="text-[#6b7280]" title="Your prompts stay on your rented GPU. Nothing is stored or logged.">
                    {GPU_PRIVACY_BADGE}
                  </span>
                </div>
                {gpuUsage.configured && (
                  <button
                    type="button"
                    onClick={() => void scaleGpuToZero()}
                    disabled={gpuScaling}
                    title="Release the idle self-hosted GPU now. Nothing is billed."
                    className="turaen-hover-pill mt-2 inline-flex h-[26px] w-full items-center justify-center rounded-full border border-[#e5e7eb] bg-white text-[10px] font-medium text-[#111827] transition-colors disabled:opacity-50"
                  >
                    {gpuScaling ? "Releasing…" : "Scale to zero now"}
                  </button>
                )}
                {!plan.localEntitlement && gpuUsage.dueInvoice && (
                  <div className="mt-1.5 flex items-center justify-between border-t border-[#e5e7eb] pt-1.5 text-[10px] tabular-nums">
                    <span className="text-[#9ca3af]">Invoice</span>
                    <span className={gpuUsage.locked ? "font-semibold text-[#a12626]" : "text-[#6b7280]"}>
                      ${Number(gpuUsage.dueInvoice.amountUsd).toFixed(2)} · {gpuUsage.dueInvoice.status}
                      {gpuUsage.dueInvoice.dueDate ? ` · due ${new Date(gpuUsage.dueInvoice.dueDate).toLocaleDateString()}` : ""}
                    </span>
                  </div>
                )}
                {!plan.localEntitlement && !gpuUsage.dueInvoice && gpuUsage.draftAmountUsd > 0 && (
                  <div className="mt-1.5 flex items-center justify-between border-t border-[#e5e7eb] pt-1.5 text-[10px] tabular-nums">
                    <span className="text-[#9ca3af]">Accrued</span>
                    <span className="text-[#6b7280]">${Number(gpuUsage.draftAmountUsd).toFixed(2)} · draft</span>
                  </div>
                )}
                {!gpuUsage.locked && gpuUsage.dueInvoice && gpuUsage.dueInvoice.status !== "paid" && (
                  <button
                    type="button"
                    onClick={() => void payGpuInvoice()}
                    disabled={gpuPaying}
                    className="turaen-hover-pill mt-2 inline-flex h-[26px] w-full items-center justify-center rounded-full border border-[#e5e7eb] bg-white text-[10px] font-medium text-[#111827] transition-colors disabled:opacity-50"
                  >
                    {gpuPaying ? "Paying…" : "Pay Invoice"}
                  </button>
                )}
                {gpuBillingNotice && (
                  <p role="status" className="mt-2 text-[10px] leading-4 text-[#6b7280]">{gpuBillingNotice}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setFeedbackModalOpen(true)}
                className="turaen-hover-pill flex h-[32px] w-full items-center gap-2 rounded-lg px-3 text-xs font-medium text-[#6b7280] transition-colors hover:text-[#111827]"
              >
                <MessageSquare size={13} strokeWidth={1.5} />
                <span>Give Feedback</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSettingsTab("general")
                  setIsSettingsOpen(true)
                }}
                className="turaen-hover-pill flex h-[32px] w-full items-center gap-2 rounded-lg px-3 text-xs font-medium text-[#6b7280] transition-colors hover:text-[#111827]"
              >
                <Settings2 size={13} strokeWidth={1.5} />
                <span>Settings</span>
              </button>
            </div>
          </aside>
        )}

        {/* ========================================================= */}
        {/* MAIN VIEW AREA                                            */}
        {/* ========================================================= */}
        <main className="ideaai-canvas relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* CENTER CONTENT: EMPTY STATE (REFERENCE 8) OR ACTIVE CONVERSATION */}
          {messages.length === 0 ? (
            <section className="flex min-h-0 flex-1 flex-col overflow-hidden justify-between">
              <div className="grid min-h-0 flex-1 place-items-center px-5 pt-8 text-center sm:pt-12">
                <div className="turaen-welcome flex flex-col items-center gap-6 max-w-xl">
                  {/* Animated Turaen arch mark: larger, prominent, gentle breathing float + sheen. */}
                  <div className="relative grid h-28 w-28 place-items-center">
                    <TuraenLogo className="turaen-arch-mark h-20 w-20 text-[#111827]" />
                    <span aria-hidden="true" className="turaen-sheen pointer-events-none absolute inset-0 rounded-3xl" />
                  </div>
                  <h1 className="headline-display tracking-tight text-[#111827]">
                    Welcome back{userName ? `, ${userName}` : ""}. Where should we pick up?
                  </h1>
                </div>
              </div>
              <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-6 sm:px-6">{renderComposer()}</div>
            </section>
          ) : (
            <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              {(() => {
                const firstUser = renderedMessages.find((message) => message.role === "user")
                const promptLabel = firstUser?.content?.replace(/\s+/g, " ").trim() || "Working session"
                return <header className="turaen-prompt-header flex shrink-0 items-center gap-3 border-b border-[#e5e7eb] bg-[#ffffff] px-4 py-3 sm:px-6">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[#e5e7eb] bg-[#f8f9fa] text-[#6b7280]"><Sparkles size={12} strokeWidth={1.5} /></span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[#6b7280]">{promptLabel}</span>
                  {planSteps.length > 0 && <button type="button" onClick={() => { setInspectorTab("plan"); setInspectorOpen(true) }} className="turaen-hover-pill shrink-0 rounded-full border border-[#e5e7eb] bg-[#f8f9fa] px-2.5 py-1 text-[10px] font-medium text-[#6b7280] transition-colors">{planSteps.length} steps</button>}
                </header>
              })()}
              <div ref={chatViewportRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-8 sm:py-10">
                {userTurns.length > 0 && <nav aria-label="Conversation turns" className="absolute left-0 top-1/2 z-20 hidden w-3 -translate-y-1/2 flex-col items-center gap-1.5 md:flex">{userTurns.map((turn, turnIndex) => <button key={turn.id} type="button" onClick={() => scrollToTurn(turn.id)} title={turn.content.slice(0, 120)} aria-label={`Jump to turn ${turnIndex + 1}`} className={`group relative h-0.5 rounded-full transition-all ${activeTurnId === turn.id ? "w-3 bg-[#111827]" : "w-2 bg-[#d1d5db] hover:w-3 hover:bg-[#9ca3af]"}`}><span className="pointer-events-none absolute left-4 top-1/2 hidden w-52 -translate-y-1/2 rounded-lg border border-[#e5e7eb] bg-white px-2.5 py-2 text-left text-[10px] leading-4 text-[#4b5563] shadow-xl group-hover:block">{turn.content.slice(0, 140)}{turn.content.length > 140 ? "…" : ""}</span></button>)}</nav>}
                <div className="mx-auto w-full max-w-3xl space-y-6 pb-6">
                  {renderedMessages.map((message, index) => (
                    <motion.div
                      key={`${message.id || "message"}-${index}`}
                      ref={(node) => { messageRefs.current[message.id] = node }}
                      data-message-id={message.id}
                      data-turn-id={renderedMessages.slice(0, index + 1).reverse().find((item) => item.role === "user")?.id || message.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`ideaai-message-content min-w-0 max-w-[90%] break-words select-text text-sm leading-6 ${
                          message.role === "user"
                            ? "rounded-[18px] border border-[#e5e7eb] bg-[#f1f3f5] px-4 py-3 text-[#111827]"
                            : "text-[#111827]"
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          {message.role === "assistant" && <TuraenLogo className="mt-1 h-4 w-4 shrink-0 text-[#111827]" />}
                          <div className="min-w-0 flex-1">
                            {message.role === "user" && message.attachments && message.attachments.length > 0 && (
                              <div className="mb-2 flex flex-wrap gap-2">
                                {message.attachments.map((attachment, attachmentIndex) => (
                                  <a
                                    key={`${message.id}-attachment-${attachmentIndex}`}
                                    href={attachment.dataUrl}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    title={attachment.name || `Attached image ${attachmentIndex + 1}`}
                                    className="group block overflow-hidden rounded-[12px] border border-black/10 transition-shadow hover:shadow-md"
                                  >
                                    <img
                                      src={attachment.dataUrl}
                                      alt={attachment.name || `Attached image ${attachmentIndex + 1}`}
                                      className="h-24 w-24 object-cover"
                                    />
                                  </a>
                                ))}
                              </div>
                            )}
                            <AntigravityMarkdown
                              content={message.content}
                              onApplyToFile={applyCodeToFile}
                              sanitize={message.role === "assistant"}
                              elapsedSeconds={(status === "submitted" || status === "streaming") && index === renderedMessages.length - 1 ? thinkingSeconds : undefined}
                              meta={message.role === "assistant" ? {
                                model: message.model || (index === renderedMessages.length - 1 && (status === "submitted" || status === "streaming") ? selectedModel : undefined),
                                durationSeconds: message.durationSeconds ?? (index === renderedMessages.length - 1 && (status === "submitted" || status === "streaming") ? thinkingSeconds : undefined),
                                tokensPerSecond: message.tokensPerSecond ?? (index === renderedMessages.length - 1 ? lastTelemetry?.tokPerSecond : undefined),
                              } : undefined}
                            />
                          </div>
                        </div>
                        {message.role === "assistant" && <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-[#e5e7eb] pt-2 text-[#9ca3af]">{(message.model || message.durationSeconds !== undefined) && <span className="mr-1 inline-flex items-center gap-1.5 pl-1 text-[10px] text-[#9ca3af]">{message.model && <span className="max-w-[160px] truncate">{message.model}</span>}{message.durationSeconds !== undefined && <span className="tabular-nums">· {Math.max(1, Math.round(message.durationSeconds))}s</span>}</span>}
                          <button type="button" onClick={() => void copyResponse(message)} title="Copy full response" aria-label="Copy full response" className="turaen-hover-pill inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px]">{copiedMessageId === message.id ? <Check size={12} /> : <Clipboard size={12} />}<span>{copiedMessageId === message.id ? "Copied" : "Copy"}</span></button>
                          <button type="button" onClick={() => void recordFeedback(message, "like", messages.findIndex((item) => item.id === message.id))} title="Good response" aria-label="Good response" className={`turaen-hover-pill inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] ${feedbackByMessage[message.id] === "like" ? "text-emerald-600" : ""}`}><ThumbsUp size={12} /><span>Good response</span></button>
                          <button type="button" onClick={() => void recordFeedback(message, "unlike", messages.findIndex((item) => item.id === message.id))} title="Bad response" aria-label="Bad response" className={`turaen-hover-pill inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] ${feedbackByMessage[message.id] === "unlike" ? "text-red-600" : ""}`}><ThumbsDown size={12} /><span>Bad response</span></button>
                          <button type="button" title="More actions" aria-label="More actions" className="turaen-hover-pill ml-auto grid h-6 w-6 place-items-center rounded-md text-[12px] leading-none text-[#9ca3af] hover:text-[#4b5563]">···</button>
                        </div>}
                      </div>
                    </motion.div>
                  ))}
                  {status === "submitted" && (
                    <div className="flex items-center gap-2 px-1 py-2 text-xs text-[#6b7280]">
                      <IdeaAILogo className="h-4 w-4 opacity-50 grayscale" />
                      <span className="rounded-full border border-[#e5e7eb] px-2 py-0.5 font-medium">{activeBrand}</span>
                      <span>Working… {Math.max(1, thinkingSeconds)}s</span>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              </div>
              <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-6 sm:px-6">{renderComposer()}</div>
            </section>
          )}
        </main>

        {inspectorOpen && (
          <WorkspaceInspector
            tab={inspectorTab}
            onTabChange={setInspectorTab}
            steps={planSteps}
            changes={workspaceChanges}
            onRevert={(change) => void revertWorkspaceChange(change)}
            onAccept={acceptWorkspaceChange}
          />
        )}
        {inspectorOpen && gitPullRequestUrl && (
          <div className="pointer-events-auto absolute bottom-4 right-4 z-20 rounded-xl border border-emerald-500/30 bg-white px-3 py-2 text-xs shadow-xl">
            <span className="mr-2 text-[#6b7280]">Pull Request ready</span>
            <a href={gitPullRequestUrl} target="_blank" rel="noreferrer" className="font-medium text-emerald-600 underline underline-offset-2">Open on GitHub</a>
          </div>
        )}
      </div>

      {/* Edit Project Dialog */}
      {editingProject && (
        <div data-research-lab className="turaen-modal-overlay fixed inset-0 z-[90] grid place-items-center p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-edit-title"
            className="turaen-settings-dialog w-full max-w-xl p-6 text-[#111827]"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-[#9ca3af]">
                  Workspace project
                </p>
                <h2 id="project-edit-title" className="mt-1 headline-md text-xl font-medium tracking-tight text-[#111827]">
                  Edit project
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                aria-label="Close"
                className="turaen-hover-pill grid h-8 w-8 place-items-center rounded-lg text-[#9ca3af] hover:text-[#111827]"
              >
                ×
              </button>
            </div>
            <label className="mt-5 block text-xs font-medium text-[#6b7280]">
              Project name
              <input
                value={draftProjectName}
                onChange={(event) => setDraftProjectName(event.target.value)}
                className="mt-2 w-full h-[40px] rounded-full border border-[#e5e7eb] bg-transparent px-4 text-sm text-[#111827] outline-none focus:border-[#111827]"
              />
            </label>
            <div className="mt-5 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#6b7280]">Source folders</h3>
              <span className="text-[10px] text-[#9ca3af]">{draftProjectFolders.length}</span>
            </div>
            <div className="mt-2 max-h-48 overflow-y-auto rounded-[16px] border border-[#e5e7eb] bg-[#f8f9fa]">
              {draftProjectFolders.map((folder) => (
                <div
                  key={folder}
                  className="flex items-center gap-3 border-b border-[#e5e7eb] px-4 py-3 last:border-b-0"
                >
                  <span className="min-w-0 flex-1 truncate text-xs text-[#4b5563]" title={folder}>
                    {folder.split(/[\\/]/).filter(Boolean).pop() || folder}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraftProjectFolders((items) => items.filter((item) => item !== folder))}
                    aria-label={`Remove ${folder}`}
                    className="turaen-hover-pill grid h-7 w-7 place-items-center rounded-lg text-[#9ca3af] hover:text-[#111827]"
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={handleFolderSelect}
                className="turaen-hover-pill flex w-full items-center gap-3 px-4 py-3 text-left text-xs text-[#6b7280]"
              >
                <span className="text-sm">＋</span>Add source folder
              </button>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setProjects((items) => items.filter((item) => item.id !== editingProject.id))
                  if (selectedProject === editingProject.name) setSelectedProject(null)
                  setEditingProject(null)
                }}
                className="rounded-full bg-red-500/10 px-4 py-2 text-xs font-medium text-red-600 hover:bg-red-500/20"
              >
                Remove project
              </button>
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingProject(null)}
                  className="turaen-hover-pill rounded-full px-4 py-2 text-xs text-[#6b7280]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={saveProjectEditor}
                  className="turaen-action-pill h-[36px] px-5 rounded-[40px] text-button-token font-medium"
                >
                  Save
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Approval Dialog */}
      {pendingApproval && (
        <div data-research-lab className="turaen-modal-overlay fixed inset-0 z-[95] grid place-items-center p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="approval-title"
            className="turaen-settings-dialog w-full max-w-md p-5 text-[#111827]"
          >
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9ca3af]">
              Agent approval
            </p>
            <h2 id="approval-title" className="mt-2 text-lg font-semibold tracking-tight text-[#111827]">
              {pendingApproval.title}
            </h2>
            <pre className="mt-4 max-h-48 overflow-auto rounded-[14px] border border-[#e5e7eb] bg-[#f8f9fa] p-3 text-xs leading-5 text-[#4b5563] font-mono">
              {pendingApproval.detail}
            </pre>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => resolveApproval(false)}
                className="turaen-hover-pill h-[36px] px-4 rounded-full text-xs text-[#6b7280]"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => resolveApproval(true)}
                className="turaen-action-pill h-[36px] px-5 rounded-[40px] text-button-token font-medium"
              >
                Approve
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Get Started / auth gate — shown for guests when they attempt a gated action. */}
      <AnimatePresence>
        {showAuthGate && (
          <motion.div
            key="auth-gate"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="turaen-modal-overlay absolute inset-0 z-[120] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Get started with Turaen"
          >
            <div className="h-full max-h-[92%] w-full max-w-lg overflow-hidden rounded-3xl">
              <GetStartedGate
                onAuthenticated={handleGateAuthenticated}
                onContinueAsGuest={continueAsGuest}
                reason={authGateReason}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modals */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        initialTab={settingsTab}
        userEmail={userEmail}
        onUseModel={selectLocalModel}
        plan={plan}
        onPlanChange={updatePlan}
      />

      <SkillsModal
        isOpen={skillsModalOpen}
        onClose={() => setSkillsModalOpen(false)}
      />

      <FeedbackModal
        isOpen={feedbackModalOpen}
        onClose={() => setFeedbackModalOpen(false)}
      />

      <NightShiftPanel
        isOpen={nightShiftOpen}
        onClose={() => setNightShiftOpen(false)}
        currentWorkspaceRoot={workspaceRoot}
        onSelectWorkspace={handleFolderSelect}
        onOpenModelHub={() => {
          setNightShiftOpen(false)
          setSettingsTab("provider-local")
          setIsSettingsOpen(true)
        }}
        plan={plan}
        onUpgrade={requestUpgrade}
      />

      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onOpenNightShift={() => setNightShiftOpen(true)}
        onOpenSettings={() => { setSettingsTab("general"); setIsSettingsOpen(true) }}
        onOpenBilling={() => { setSettingsTab("provider-account"); setIsSettingsOpen(true) }}
        onRunGit={() => { setInspectorTab("changes"); setInspectorOpen(true) }}
        onFocusComposer={() => textareaRef.current?.focus()}
        onSwitchModel={() => { setSettingsTab("provider-local"); setIsSettingsOpen(true) }}
        onRunCommand={(command) => { if (requiresProForSlashCommand(command, plan)) { requestUpgrade(`${command} is included with Turaen Pro.`); return } setLocalInput(`${command} `); textareaRef.current?.focus() }}
      />
      <UpgradeModal isOpen={Boolean(upgradeReason)} reason={upgradeReason || undefined} plan={plan} onClose={() => setUpgradeReason(null)} />
      {upgradeSuccess && <div className="fixed inset-0 z-50 grid place-items-center bg-emerald-600/95 p-6 text-white"><div className="flex max-w-md flex-col items-center text-center"><motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 16 }} className="grid h-24 w-24 place-items-center rounded-full border-4 border-white/80 bg-white text-emerald-600 shadow-2xl"><CheckCircle2 className="h-14 w-14" strokeWidth={2.5} /></motion.div><h2 className="mt-7 text-3xl font-semibold tracking-tight">Turaen Pro is active</h2><p className="mt-3 text-sm text-white/85">Your workspace has been upgraded. Full local models, cloud providers, and Night Shift automation are now available.</p><button type="button" onClick={() => setUpgradeSuccess(false)} className="mt-8 rounded-full bg-white px-6 py-3 text-sm font-medium text-emerald-700 transition hover:bg-emerald-50">Continue to workspace</button></div></div>}
      </div>
    </div>
  )
}
