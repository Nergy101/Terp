//! Every icon the UI uses, from one place: Mage Icons (https://mageicons.com) wherever Mage has the
//! icon, lucide for the few it doesn't (git, terminal, spinner, …). Import icons from here, never from
//! "lucide-react" directly. Add a Mage icon: list it in scripts/gen-mage-icons.mjs, regenerate, export it below.
import { MageIcon, mageIcon, type IconProps } from "@/shell/MageIcon";

export type { IconProps };

// ---- Mage ---------------------------------------------------------------------------------------
export const X = mageIcon("multiply");
export const XCircle = mageIcon("multiply-circle");
export const AlertTriangle = mageIcon("exclamation-square");
export const ArrowDown = mageIcon("arrow-down");
export const ArrowUp = mageIcon("arrow-up");
export const ArrowRight = mageIcon("arrow-right");
export const Bell = mageIcon("notification-bell");
export const BellRing = mageIcon("notification-bell-fill");
export const Bot = mageIcon("robot");
export const Check = mageIcon("check");
export const CheckCircle2 = mageIcon("check-circle");
export const Checklist = mageIcon("checklist");
export const ChevronDown = mageIcon("chevron-down");
export const ChevronRight = mageIcon("chevron-right");
export const ChevronsLeft = mageIcon("double-arrow-left");
export const ChevronsRight = mageIcon("double-arrow-right");
export const Copy = mageIcon("copy");
export const Download = mageIcon("download");
export const ExternalLink = mageIcon("external-link");
export const File = mageIcon("file");
export const Folder = mageIcon("folder");
export const FolderOpen = mageIcon("folder-open");
export const FolderPlus = mageIcon("folder-plus");
export const Globe = mageIcon("globe");
export const History = mageIcon("clock");
export const Info = mageIcon("information-circle");
export const Keyboard = mageIcon("keyboard");
export const MessageSquareText = mageIcon("message-square");
export const Moon = mageIcon("moon");
export const Play = mageIcon("play");
export const Plus = mageIcon("plus");
export const RefreshCw = mageIcon("refresh");
export const RotateCcw = mageIcon("reload-reverse");
export const RotateCw = mageIcon("reload");
export const Search = mageIcon("search");
export const Settings = mageIcon("settings");
export const Settings2 = mageIcon("settings");
export const Sparkles = mageIcon("stars-a");
export const Square = mageIcon("stop");
export const Sun = mageIcon("sun");
export const Trash2 = mageIcon("trash-2");
export const User = mageIcon("user");
export const Wrench = mageIcon("wrench");
export const Zap = mageIcon("zap");

/** Bookmark — Terp's one "pin this" icon (there are no stars): outline, or solid when `filled`. */
export function Bookmark({ filled = false, ...props }: IconProps & { filled?: boolean }) {
  return <MageIcon name={filled ? "bookmark-fill" : "bookmark"} {...props} />;
}

// ---- lucide: no Mage equivalent -------------------------------------------------------------------
export {
  AlarmClock,
  Anchor,
  BellOff,
  ArrowDownToLine,
  ArrowUpFromLine,
  Code2,
  Columns2,
  Command,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  GitPullRequest,
  Kanban,
  SendHorizontal,
  Loader2,
  LoaderCircle,
  Merge,
  Pencil,
  Split,
  SquareTerminal,
  SunMoon,
  Terminal,
  TerminalSquare,
  Ticket,
  Volume2,
  VolumeX,
  Workflow,
} from "lucide-react";
