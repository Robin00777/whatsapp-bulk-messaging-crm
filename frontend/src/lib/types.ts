export type Role = "super_admin" | "owner" | "agent";

export type Feature = "inbox" | "campaigns" | "import" | "export" | "automation" | "billing" | "team" | "chatbot";
export type Features = Record<Feature, boolean>;

export type Me = {
  features?: Features;
  id: number;
  email: string;
  name: string;
  role: Role;
  tenant: { id: number; name: string; status: string; default_country_code: string } | null;
};

export type WaSummary = {
  display_phone_number: string;
  verified_name: string;
  quality_rating: string;
  messaging_limit_tier: string;
};

export type Dashboard = {
  whatsapp_connected: boolean;
  whatsapp: WaSummary | null;
  contacts: { total: number; opted_in: number; opted_out: number };
  messages: {
    total: number; submitted: number; sent: number; delivered: number; read: number; failed: number;
    pending: number; received: number; delivery_rate: number; read_rate: number;
  };
  unread_conversations: number;
  campaigns_total: number;
  campaigns_running: number;
  recent_campaigns: { id: number; name: string; status: CampaignStatus; total: number; created_at: string }[];
  series: { date: string; sent: number; delivered: number; read: number; failed: number; received: number }[];
  days: number;
};

export type Contact = {
  id: number; name: string; phone: string; email: string; tags: string[]; custom_fields: Record<string, string>;
  opted_in: boolean; opted_out: boolean; consent_source: string; consent_at: string | null; created_at: string;
  last_message_at: string | null;
};

export type Page<T> = { total: number; page: number; page_size: number; items: T[] };

export type MsgStatus = "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "cancelled" | "received";

export type Message = {
  id: number; direction: "in" | "out"; type: string; body: string; status: MsgStatus; error_message: string;
  campaign_id: number | null; created_at: string; sent_at: string | null; delivered_at: string | null; read_at: string | null;
};

export type Conversation = {
  contact: { id: number; name: string; phone: string; opted_out: boolean };
  unread: number; last_message_at: string; window_open: boolean; last_message: Message | null;
};

export type Thread = {
  contact: { id: number; name: string; phone: string; opted_in: boolean; opted_out: boolean; last_inbound_at: string | null };
  window_open: boolean;
  bot?: "off" | "on" | "paused";
  messages: Message[];
};

export type TemplateComponent = {
  type: string; format?: string; text?: string;
  buttons?: { type: string; text: string; url?: string; phone_number?: string }[];
};

export type Template = {
  id: number; name: string; language: string; category: string; status: string; components: TemplateComponent[];
  parameter_format: string; rejected_reason: string; synced_at: string | null;
  variables: { key: string; label: string }[]; header_media: string | null; header_ref: string; header_image: string;
};

export type WaAccount =
  | { connected: false }
  | {
      connected: true; status: string; phone_number_id: string; waba_id: string; display_phone_number: string;
      verified_name: string; quality_rating: string; messaging_limit_tier: string; daily_limit: number | null;
      rate_per_second: number; has_token: boolean; connected_at: string | null; last_checked_at: string | null;
      warning?: string;
    };

export type CampaignStatus = "draft" | "scheduled" | "running" | "paused" | "completed" | "cancelled";

export type CampaignStats = {
  queued: number; sending: number; sent: number; delivered: number; read: number; failed: number; cancelled: number;
  total: number; delivered_total: number; pending: number; submitted: number; delivery_rate: number; read_rate: number;
};

export type Campaign = {
  id: number; name: string; status: CampaignStatus;
  template: { id: number; name: string; language: string; category: string };
  scheduled_at: string | null; started_at: string | null; completed_at: string | null; created_at: string;
  stats: CampaignStats;
  waiting_for?: "tier_limit" | "balance" | "budget" | null;
};

export type Audience = { mode: "all" | "filter" | "ids"; tag?: string; search?: string; status?: string; contact_ids?: number[] };

export type AudienceStats = {
  selected: number; requested_ids: number | null; duplicates_removed: number; suppressed_opted_out: number;
  opted_in: number; no_consent_excluded: number; eligible: number; requires_opt_in: boolean;
  daily_limit: number | null; sent_last_24h: number; remaining_today: number | null;
};

export type VarSpec = { type: "field" | "text"; value: string; fallback?: string };

export type ImportPreview = {
  headers: string[]; total_rows: number; sample: string[][];
  suggested_mapping: { phone: string | null; name: string | null; email: string | null; tags: string | null; opt_in: string | null };
  sample_phones: (string | null)[];
};

export type ImportResult = { id?: number; total_rows: number; imported: number; updated: number; duplicates: number; invalid: number };
export type ImportJob = ImportResult & { id: number; filename: string; created_at: string };

export type Member = { id: number; name: string; email: string; role: Role; is_active: boolean; last_login_at: string | null; created_at: string };
export type AutoReply = { id: number; keyword: string; reply_text: string; is_active: boolean };

export type AdminStats = {
  tenants_total: number; tenants_active: number; tenants_inactive: number; whatsapp_connected: number;
  campaigns_total: number; contacts_total: number; messages_out: number; delivered: number; read: number;
  failed: number; messages_in: number;
};

export type Budget = { monthly_budget: number | null; stop_at_budget: boolean; remaining: number | null };
export type WalletInfo = {
  enabled: boolean; currency: string; balance: number; rates: Record<string, number>; spent_this_month: number; messages_this_month: number;
  by_category: { category: string; volume: number; cost: number }[]; series: { date: string; cost: number }[];
  entries: { id: number; kind: string; amount: number; note: string; created_at: string }[]; online_payment: boolean;
};
export type Billing =
  | ({ mode: "wallet" } & WalletInfo)
  | { mode: "meta"; connected: false; budget: Budget }
  | {
      mode: "meta"; connected: true; currency: string; spent_this_month: number; messages_this_month: number;
      by_category: { category: string; volume: number; cost: number }[]; series: { date: string; cost: number }[];
      rates: Record<string, number>; can_send: string; issues: string[]; budget: Budget; checked_at: string;
    };

export type BotConfig = {
  enabled: boolean; instructions: string; handoff_message: string; has_own_key: boolean; platform_key: boolean;
  model: string; daily_limit: number; pause_hours: number; used_today: number; knowledge: { used: number; max: number };
  stats: { answered: number; handoff: number; error: number; tokens: number }; last_error: string;
};
export type BotSource = { id: number; kind: "website" | "text"; title: string; url: string; content: string; pages: number; chunks: number; updated_at: string };

export type AdminTenant = {
  balance: number | null;
  features: Features;
  id: number; name: string; status: "active" | "suspended"; created_at: string; default_country_code: string;
  owner: { id: number; email: string; name: string } | null; whatsapp: WaSummary | null; contacts: number; messages_sent: number;
};

export type AuditEntry = { id: number; tenant_id: number | null; user_id: number | null; action: string; detail: Record<string, unknown>; created_at: string };
