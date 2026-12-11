export const QUEUE_NAMES = {
  GMAIL_SYNC: "gmail.sync",
  OUTLOOK_SYNC: "outlook.sync",
  ZOHO_SYNC: "zoho.sync",
  IMAP_SYNC: "imap.sync",
  EMAIL_OUTBOUND: "email.outbound",
  AUTOMATION_EVALUATE: "automation.evaluate",
  SLA_MONITOR: "sla.monitor",
  NOTIFICATIONS_DISPATCH: "notifications.dispatch",
  REPORTS_SNAPSHOT: "reports.snapshot",
  MIGRATION_IMPORT: "migration.import",
  MIGRATION_RELINK: "migration.relink",
  MAILBOX_CLEAR_HISTORY: "mailbox.clear_history",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const QUEUE_OPTIONS = {
  [QUEUE_NAMES.GMAIL_SYNC]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 15,
    expireInSeconds: 600,
  },
  [QUEUE_NAMES.OUTLOOK_SYNC]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 15,
    expireInSeconds: 600,
  },
  [QUEUE_NAMES.ZOHO_SYNC]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 15,
    expireInSeconds: 600,
  },
  [QUEUE_NAMES.IMAP_SYNC]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 15,
    expireInSeconds: 600,
  },
  [QUEUE_NAMES.EMAIL_OUTBOUND]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 30,
    expireInSeconds: 300,
  },
  [QUEUE_NAMES.AUTOMATION_EVALUATE]: {
    retryLimit: 3,
    retryBackoff: true,
    retryDelay: 10,
    expireInSeconds: 120,
  },
  [QUEUE_NAMES.SLA_MONITOR]: {
    retryLimit: 2,
    retryBackoff: false,
    expireInSeconds: 55,
  },
  [QUEUE_NAMES.NOTIFICATIONS_DISPATCH]: {
    retryLimit: 3,
    retryBackoff: true,
    retryDelay: 10,
    expireInSeconds: 120,
  },
  [QUEUE_NAMES.REPORTS_SNAPSHOT]: {
    retryLimit: 3,
    retryBackoff: true,
    retryDelay: 60,
    expireInSeconds: 900,
  },
  [QUEUE_NAMES.MIGRATION_IMPORT]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 30,
    expireInSeconds: 1800,
  },
  [QUEUE_NAMES.MIGRATION_RELINK]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 30,
    expireInSeconds: 1800,
  },
  [QUEUE_NAMES.MAILBOX_CLEAR_HISTORY]: {
    retryLimit: 5,
    retryBackoff: true,
    retryDelay: 15,
    expireInSeconds: 600,
  },
} as const;

export function getDeadLetterQueueName(queue: string): string {
  return `${queue}-dlq`;
}

