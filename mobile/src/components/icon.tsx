// Centralized lucide icon map — mirrors the web nav.tsx icon choices so the
// mobile app and the website use the same glyph vocabulary. Screens reference
// icons by semantic name (`<Icon name="accounts" />`) instead of importing
// lucide components directly, so a glyph swap happens in one place.
import React from "react";
import { View } from "react-native";
import { isRtl } from "../i18n/active";
import {
  LayoutDashboard,
  LayoutGrid,
  Wallet,
  TrendingUp,
  ArrowLeftRight,
  MoreHorizontal,
  PiggyBank,
  Target,
  Upload,
  Settings,
  CreditCard,
  Landmark,
  FileText,
  ArrowUpRight,
  ArrowDownLeft,
  Search,
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
  ListOrdered,
  ChevronDown,
  Plus,
  LogOut,
  ScanFace,
  Trash2,
  Pencil,
  X,
  Check,
  RefreshCw,
  Building2,
  Tag,
  Tags,
  Sparkles,
  Megaphone,
  MessageCircle,
  Minus,
  Repeat,
  DollarSign,
  ArrowRightLeft,
  ArrowDownToLine,
  ArrowUpFromLine,
  LineChart,
  Coins,
  Scissors,
  Zap,
  ShieldCheck,
  Eye,
  Inbox,
  Link2,
  AlertTriangle,
  CalendarDays,
  Mail,
  Paperclip,
  BookOpen,
  type LucideIcon,
} from "lucide-react-native";

export const Icons = {
  dashboard: LayoutDashboard,
  accounts: Wallet,
  portfolio: TrendingUp,
  transactions: ArrowLeftRight,
  transfer: ArrowLeftRight,
  more: MoreHorizontal,
  budgets: PiggyBank,
  goals: Target,
  import: Upload,
  settings: Settings,
  subscriptions: CreditCard,
  loans: Landmark,
  reports: FileText,
  bank: Building2,
  widgets: LayoutGrid,
  inflow: ArrowUpRight,
  outflow: ArrowDownLeft,
  search: Search,
  back: ArrowLeft,
  chevronRight: ChevronRight,
  chevronLeft: ChevronLeft,
  chevronDown: ChevronDown,
  rules: ListOrdered,
  add: Plus,
  logout: LogOut,
  biometric: ScanFace,
  trash: Trash2,
  edit: Pencil,
  close: X,
  check: Check,
  refresh: RefreshCw,
  categories: Tag,
  sampleData: Sparkles,
  whatsNew: Megaphone,
  feedback: MessageCircle,
  split: Scissors,
  // Portfolio operations
  minus: Minus,
  swap: Repeat,
  dollar: DollarSign,
  fx: ArrowRightLeft,
  depositDown: ArrowDownToLine,
  withdrawUp: ArrowUpFromLine,
  performance: LineChart,
  coins: Coins,
  // Reconcile inbox
  inbox: Inbox,
  zap: Zap,
  shield: ShieldCheck,
  eye: Eye,
  link: Link2,
  alert: AlertTriangle,
  calendar: CalendarDays,
  mail: Mail,
  paperclip: Paperclip,
  guidance: BookOpen,
  tags: Tags,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof Icons;

/**
 * Icons that point along the reading direction: mirrored right to left, so a
 * row chevron points to the start edge and "back" points to where you came
 * from. Up/down/in/out icons and symmetric ones never flip.
 */
const DIRECTIONAL: ReadonlySet<IconName> = new Set<IconName>(["back", "chevronRight", "chevronLeft"]);

export function Icon({
  name,
  size = 18,
  color,
  strokeWidth = 2,
}: {
  name: IconName;
  size?: number;
  color: string;
  strokeWidth?: number;
}) {
  const Cmp = Icons[name];
  const glyph = <Cmp size={size} color={color} strokeWidth={strokeWidth} />;
  if (DIRECTIONAL.has(name) && isRtl()) {
    return <View style={{ transform: [{ scaleX: -1 }] }}>{glyph}</View>;
  }
  return glyph;
}
