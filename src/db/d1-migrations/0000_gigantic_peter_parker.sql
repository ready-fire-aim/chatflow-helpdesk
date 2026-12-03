CREATE TABLE `organization_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`email` text NOT NULL,
	`role_id` text NOT NULL,
	`team_ids` text DEFAULT '[]',
	`mailbox_ids` text DEFAULT '[]',
	`token` text NOT NULL,
	`invited_by_user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `org_invitations_token_idx` ON `organization_invitations` (`token`);--> statement-breakpoint
CREATE INDEX `org_invitations_org_email_idx` ON `organization_invitations` (`organization_id`,`email`);--> statement-breakpoint
CREATE TABLE `organization_memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`job_title` text,
	`max_concurrent_chats` integer DEFAULT 10,
	`joined_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `org_memberships_org_user_idx` ON `organization_memberships` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `org_memberships_user_idx` ON `organization_memberships` (`user_id`);--> statement-breakpoint
CREATE INDEX `org_memberships_user_org_status_idx` ON `organization_memberships` (`user_id`,`organization_id`,`status`);--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`subscription_id` text,
	`logo_url` text,
	`custom_domain` text,
	`status` text DEFAULT 'active' NOT NULL,
	`plan_tier` text DEFAULT 'pro' NOT NULL,
	`max_agents` integer DEFAULT 10 NOT NULL,
	`max_mailboxes` integer DEFAULT 10 NOT NULL,
	`last_conversation_number` integer DEFAULT 1000 NOT NULL,
	`default_timezone` text DEFAULT 'UTC' NOT NULL,
	`settings` text DEFAULT '{"undoSendTimeoutSeconds":15,"maxAttachmentSizeMb":25,"allowCustomerAutoReplies":false,"allowAgentPersonalSignatures":false,"csatEnabledByDefault":true,"brandColor":"#2563eb","sessionTimeoutMinutes":1440,"idleTimeoutMinutes":0}',
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_slug_idx` ON `organizations` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_custom_domain_idx` ON `organizations` (`custom_domain`);--> statement-breakpoint
CREATE INDEX `organizations_subscription_idx` ON `organizations` (`subscription_id`);--> statement-breakpoint
CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`provider` text NOT NULL,
	`provider_account_id` text NOT NULL,
	`refresh_token` text,
	`access_token` text,
	`expires_at` integer,
	`token_type` text,
	`scope` text,
	`id_token` text,
	`session_state` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_provider_account_idx` ON `accounts` (`provider`,`provider_account_id`);--> statement-breakpoint
CREATE INDEX `accounts_user_idx` ON `accounts` (`user_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`session_token` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`active_organization_id` text,
	`expires` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`active_organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer,
	`password_hash` text,
	`image` text,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`locale` text DEFAULT 'en' NOT NULL,
	`is_super_admin` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`active_organization_id` text,
	`last_seen_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`active_organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_idx` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `users_active_org_idx` ON `users` (`active_organization_id`);--> statement-breakpoint
CREATE TABLE `verification_tokens` (
	`identifier` text NOT NULL,
	`token` text NOT NULL,
	`expires` integer NOT NULL,
	PRIMARY KEY(`identifier`, `token`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `verification_tokens_token_idx` ON `verification_tokens` (`token`);--> statement-breakpoint
CREATE TABLE `agent_signatures` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`mailbox_id` text,
	`signature_html` text NOT NULL,
	`is_default` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_signatures_org_user_idx` ON `agent_signatures` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `permissions` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`module` text NOT NULL,
	`description` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `permissions_code_idx` ON `permissions` (`code`);--> statement-breakpoint
CREATE TABLE `role_permissions` (
	`role_id` text NOT NULL,
	`permission_id` text NOT NULL,
	PRIMARY KEY(`role_id`, `permission_id`),
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `roles` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`is_system` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `roles_org_slug_idx` ON `roles` (`organization_id`,`slug`);--> statement-breakpoint
CREATE TABLE `team_members` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`team_id` text NOT NULL,
	`user_id` text NOT NULL,
	`is_team_lead` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_members_team_user_idx` ON `team_members` (`team_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `team_members_org_user_idx` ON `team_members` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `teams` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`color` text DEFAULT '#3b82f6',
	`is_active` integer DEFAULT true NOT NULL,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `teams_org_name_idx` ON `teams` (`organization_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `teams_org_external_idx` ON `teams` (`organization_id`,`external_source`,`external_id`);--> statement-breakpoint
CREATE TABLE `user_permissions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`permission_id` text NOT NULL,
	`is_granted` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_permissions_org_user_perm_idx` ON `user_permissions` (`organization_id`,`user_id`,`permission_id`);--> statement-breakpoint
CREATE TABLE `mailbox_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`provider` text DEFAULT 'gmail_oauth' NOT NULL,
	`google_email` text NOT NULL,
	`provider_account_id` text,
	`imap_smtp_config` text,
	`encrypted_access_token` text,
	`encrypted_refresh_token` text,
	`token_iv` text,
	`token_auth_tag` text,
	`scopes` text DEFAULT '[]',
	`token_expires_at` integer,
	`status` text DEFAULT 'connected' NOT NULL,
	`connected_by_user_id` text,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connected_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mailbox_connections_mailbox_idx` ON `mailbox_connections` (`mailbox_id`);--> statement-breakpoint
CREATE INDEX `mailbox_connections_org_status_idx` ON `mailbox_connections` (`organization_id`,`status`);--> statement-breakpoint
CREATE TABLE `mailbox_permissions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`user_id` text,
	`team_id` text,
	`can_view` integer DEFAULT true NOT NULL,
	`can_reply` integer DEFAULT true NOT NULL,
	`can_assign` integer DEFAULT true NOT NULL,
	`can_manage_settings` integer DEFAULT false NOT NULL,
	`is_hidden_in_sidebar` integer DEFAULT false NOT NULL,
	`is_muted` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mailbox_permissions_org_mailbox_idx` ON `mailbox_permissions` (`organization_id`,`mailbox_id`);--> statement-breakpoint
CREATE INDEX `mailbox_permissions_org_user_idx` ON `mailbox_permissions` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `mailboxes` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`purpose` text,
	`aliases` text DEFAULT '[]',
	`default_team_id` text,
	`from_name_mode` text DEFAULT 'mailbox' NOT NULL,
	`from_name_custom` text,
	`default_reply_status` text DEFAULT 'pending' NOT NULL,
	`default_assignee_mode` text DEFAULT 'replying_if_unassigned' NOT NULL,
	`auto_bcc` text,
	`signature_html` text DEFAULT '<br><span style="color:#808080;">--<br>{%mailbox.name%}</span>',
	`signature_precedence` text DEFAULT 'agent_then_mailbox' NOT NULL,
	`auto_reply_enabled` integer DEFAULT false NOT NULL,
	`auto_reply_subject` text,
	`auto_reply_body_html` text,
	`auto_reply_only_outside_hours` integer DEFAULT false NOT NULL,
	`business_hours_id` text,
	`default_sla_policy_id` text,
	`email_template_mode` text DEFAULT 'default' NOT NULL,
	`email_template_id` text,
	`csat_enabled` integer DEFAULT true NOT NULL,
	`csat_placement` text DEFAULT 'on_close' NOT NULL,
	`data_retention_days` text DEFAULT 'forever',
	`is_active` integer DEFAULT true NOT NULL,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`default_team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mailboxes_org_email_idx` ON `mailboxes` (`organization_id`,`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `mailboxes_org_external_idx` ON `mailboxes` (`organization_id`,`external_source`,`external_id`);--> statement-breakpoint
CREATE INDEX `mailboxes_org_active_idx` ON `mailboxes` (`organization_id`,`is_active`);--> statement-breakpoint
CREATE TABLE `gmail_watch_states` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`topic_name` text NOT NULL,
	`history_id` text,
	`expiration_at` integer,
	`last_renewed_at` integer,
	`last_renewal_error` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_watch_states_mailbox_idx` ON `gmail_watch_states` (`mailbox_id`);--> statement-breakpoint
CREATE INDEX `gmail_watch_states_expiration_idx` ON `gmail_watch_states` (`expiration_at`);--> statement-breakpoint
CREATE TABLE `mailbox_sync_states` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`last_history_id` text,
	`initial_sync_completed` integer DEFAULT false NOT NULL,
	`sync_status` text DEFAULT 'idle' NOT NULL,
	`last_successful_sync_at` integer,
	`last_sync_attempt_at` integer,
	`last_sync_error` text,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`sync_progress` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mailbox_sync_states_mailbox_idx` ON `mailbox_sync_states` (`mailbox_id`);--> statement-breakpoint
CREATE INDEX `mailbox_sync_states_org_status_idx` ON `mailbox_sync_states` (`organization_id`,`sync_status`);--> statement-breakpoint
CREATE TABLE `processed_gmail_events` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`gmail_message_id` text NOT NULL,
	`gmail_thread_id` text,
	`history_id` text,
	`processed_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `processed_gmail_events_mailbox_msg_idx` ON `processed_gmail_events` (`mailbox_id`,`gmail_message_id`);--> statement-breakpoint
CREATE TABLE `sync_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`sync_type` text NOT NULL,
	`status` text NOT NULL,
	`start_history_id` text,
	`end_history_id` text,
	`messages_processed` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer,
	`error_message` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sync_logs_org_mailbox_created_idx` ON `sync_logs` (`organization_id`,`mailbox_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `customer_companies` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`domain` text,
	`domains` text DEFAULT '[]',
	`website` text,
	`description` text,
	`industry` text,
	`location` text,
	`notes` text,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `customer_companies_org_name_idx` ON `customer_companies` (`organization_id`,`name`);--> statement-breakpoint
CREATE INDEX `customer_companies_org_created_idx` ON `customer_companies` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `customer_companies_org_domain_idx` ON `customer_companies` (`organization_id`,`domain`);--> statement-breakpoint
CREATE UNIQUE INDEX `customer_companies_org_external_idx` ON `customer_companies` (`organization_id`,`external_source`,`external_id`);--> statement-breakpoint
CREATE TABLE `customer_emails` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`email` text NOT NULL,
	`is_primary` integer DEFAULT false NOT NULL,
	`is_verified` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_emails_org_email_idx` ON `customer_emails` (`organization_id`,`email`);--> statement-breakpoint
CREATE INDEX `customer_emails_customer_idx` ON `customer_emails` (`customer_id`);--> statement-breakpoint
CREATE TABLE `customer_merge_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`target_customer_id` text NOT NULL,
	`merged_customer_id` text NOT NULL,
	`merged_customer_snapshot` text NOT NULL,
	`merged_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`merged_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `customer_merge_logs_org_target_idx` ON `customer_merge_logs` (`organization_id`,`target_customer_id`);--> statement-breakpoint
CREATE TABLE `customer_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`author_user_id` text,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `customer_notes_org_customer_idx` ON `customer_notes` (`organization_id`,`customer_id`);--> statement-breakpoint
CREATE TABLE `customer_tags` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_tags_customer_tag_idx` ON `customer_tags` (`customer_id`,`tag_id`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`first_name` text,
	`last_name` text,
	`full_name` text NOT NULL,
	`primary_email` text NOT NULL,
	`company_id` text,
	`company_name` text,
	`job_title` text,
	`avatar_url` text,
	`phones` text DEFAULT '[]',
	`chats` text DEFAULT '[]',
	`websites` text DEFAULT '[]',
	`social_profiles` text DEFAULT '[]',
	`background_notes` text,
	`address_lines` text DEFAULT '[]',
	`city` text,
	`state` text,
	`postal_code` text,
	`country` text,
	`first_contact_at` integer,
	`last_contact_at` integer,
	`total_conversations_count` integer DEFAULT 0 NOT NULL,
	`open_conversations_count` integer DEFAULT 0 NOT NULL,
	`pending_conversations_count` integer DEFAULT 0 NOT NULL,
	`closed_conversations_count` integer DEFAULT 0 NOT NULL,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `customer_companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_org_primary_email_idx` ON `customers` (`organization_id`,`primary_email`);--> statement-breakpoint
CREATE UNIQUE INDEX `customers_org_external_idx` ON `customers` (`organization_id`,`external_source`,`external_id`);--> statement-breakpoint
CREATE INDEX `customers_org_name_idx` ON `customers` (`organization_id`,`full_name`);--> statement-breakpoint
CREATE INDEX `customers_org_last_contact_idx` ON `customers` (`organization_id`,`last_contact_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`message_id` text,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`storage_key` text NOT NULL,
	`gmail_attachment_id` text,
	`content_id` text,
	`is_inline` integer DEFAULT false NOT NULL,
	`is_public` integer DEFAULT false NOT NULL,
	`uploaded_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `attachments_org_conv_idx` ON `attachments` (`organization_id`,`conversation_id`);--> statement-breakpoint
CREATE INDEX `attachments_message_idx` ON `attachments` (`message_id`);--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`number` integer NOT NULL,
	`mailbox_id` text NOT NULL,
	`customer_id` text,
	`customer_email` text,
	`assigned_user_id` text,
	`assigned_team_id` text,
	`status` text DEFAULT 'open' NOT NULL,
	`state` text DEFAULT 'published' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`subject` text,
	`preview` text DEFAULT '' NOT NULL,
	`gmail_thread_id` text,
	`cc_emails` text DEFAULT '[]',
	`bcc_emails` text DEFAULT '[]',
	`custom_fields` text DEFAULT '[]',
	`threads_count` integer DEFAULT 0 NOT NULL,
	`has_attachments` integer DEFAULT false NOT NULL,
	`is_starred` integer DEFAULT false NOT NULL,
	`is_read_by_agent` integer DEFAULT false NOT NULL,
	`imported` integer DEFAULT false NOT NULL,
	`source_type` text DEFAULT 'email' NOT NULL,
	`source_via` text DEFAULT 'customer' NOT NULL,
	`created_by_user_id` text,
	`created_by_customer_id` text,
	`closed_by_user_id` text,
	`first_reply_at` integer,
	`last_reply_at` integer,
	`last_reply_from` text,
	`last_customer_reply_at` integer,
	`last_agent_reply_at` integer,
	`customer_waiting_since` integer,
	`closed_at` integer,
	`reopened_at` integer,
	`reopened_count` integer DEFAULT 0 NOT NULL,
	`due_at` integer,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`closed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_org_number_idx` ON `conversations` (`organization_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_mailbox_gmail_thread_idx` ON `conversations` (`mailbox_id`,`gmail_thread_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_org_external_idx` ON `conversations` (`organization_id`,`external_source`,`external_id`);--> statement-breakpoint
CREATE INDEX `conversations_org_mailbox_status_reply_idx` ON `conversations` (`organization_id`,`mailbox_id`,`state`,`status`,`last_reply_at`);--> statement-breakpoint
CREATE INDEX `conversations_org_assignee_status_idx` ON `conversations` (`organization_id`,`assigned_user_id`,`state`,`status`,`last_reply_at`);--> statement-breakpoint
CREATE INDEX `conversations_org_customer_idx` ON `conversations` (`organization_id`,`customer_id`);--> statement-breakpoint
CREATE INDEX `conversations_org_state_status_reply_idx` ON `conversations` (`organization_id`,`state`,`status`,`last_reply_at`);--> statement-breakpoint
CREATE INDEX `conversations_org_state_created_idx` ON `conversations` (`organization_id`,`state`,`created_at`);--> statement-breakpoint
CREATE TABLE `internal_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`message_id` text,
	`author_user_id` text NOT NULL,
	`body_html` text NOT NULL,
	`body_text` text,
	`mentioned_user_ids` text DEFAULT '[]',
	`is_pinned` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `internal_notes_org_conv_idx` ON `internal_notes` (`organization_id`,`conversation_id`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`type` text NOT NULL,
	`subtype` text,
	`state` text DEFAULT 'published' NOT NULL,
	`status_applied` text,
	`action_type` text,
	`action_data` text,
	`sender_user_id` text,
	`sender_customer_id` text,
	`from_email` text,
	`from_name` text,
	`to_emails` text DEFAULT '[]',
	`cc_emails` text DEFAULT '[]',
	`bcc_emails` text DEFAULT '[]',
	`body_html` text,
	`body_text` text,
	`body_original` text,
	`raw_headers` text,
	`mentioned_user_ids` text DEFAULT '[]',
	`gmail_message_id` text,
	`gmail_thread_id` text,
	`rfc_message_id` text,
	`in_reply_to` text,
	`references_header` text,
	`outlook_thread_index` text,
	`outlook_thread_topic` text,
	`has_attachments` integer DEFAULT false NOT NULL,
	`is_first` integer DEFAULT false NOT NULL,
	`saved_reply_id` text,
	`send_status` text,
	`scheduled_at` integer,
	`send_error` text,
	`scheduled_job_id` text,
	`opened_by_customer_at` integer,
	`edited_by_user_id` text,
	`edited_at` integer,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`sender_customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`edited_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_mailbox_gmail_msg_idx` ON `messages` (`mailbox_id`,`gmail_message_id`);--> statement-breakpoint
CREATE INDEX `messages_org_conv_created_idx` ON `messages` (`organization_id`,`conversation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `messages_rfc_message_id_idx` ON `messages` (`organization_id`,`rfc_message_id`);--> statement-breakpoint
CREATE INDEX `messages_org_created_type_idx` ON `messages` (`organization_id`,`created_at`,`type`);--> statement-breakpoint
CREATE TABLE `conversation_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`previous_user_id` text,
	`assigned_user_id` text,
	`previous_team_id` text,
	`assigned_team_id` text,
	`assigned_by_actor_type` text NOT NULL,
	`assigned_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`previous_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`previous_team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `conv_assignments_org_conv_idx` ON `conversation_assignments` (`organization_id`,`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `conversation_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`draft_type` text DEFAULT 'reply' NOT NULL,
	`to_emails` text DEFAULT '[]',
	`cc_emails` text DEFAULT '[]',
	`bcc_emails` text DEFAULT '[]',
	`body_html` text DEFAULT '' NOT NULL,
	`attachment_ids` text DEFAULT '[]',
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conv_drafts_conv_user_idx` ON `conversation_drafts` (`conversation_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `conv_drafts_org_user_idx` ON `conversation_drafts` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `conversation_events` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`event_type` text NOT NULL,
	`event_version` integer DEFAULT 1 NOT NULL,
	`actor_type` text NOT NULL,
	`actor_id` text,
	`payload` text DEFAULT '{}',
	`processed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conv_events_org_conv_created_idx` ON `conversation_events` (`organization_id`,`conversation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `conv_events_org_type_created_idx` ON `conversation_events` (`organization_id`,`event_type`,`created_at`);--> statement-breakpoint
CREATE TABLE `conversation_followers` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conv_followers_conv_user_idx` ON `conversation_followers` (`conversation_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `saved_inbox_views` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`icon` text DEFAULT 'Filter',
	`created_by_user_id` text NOT NULL,
	`is_shared` integer DEFAULT false NOT NULL,
	`filters` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `saved_inbox_views_org_user_idx` ON `saved_inbox_views` (`organization_id`,`created_by_user_id`);--> statement-breakpoint
CREATE TABLE `conversation_tags` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`added_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conv_tags_conv_tag_idx` ON `conversation_tags` (`conversation_id`,`tag_id`);--> statement-breakpoint
CREATE INDEX `conv_tags_org_tag_idx` ON `conversation_tags` (`organization_id`,`tag_id`);--> statement-breakpoint
CREATE TABLE `custom_fields` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text,
	`name` text NOT NULL,
	`key` text NOT NULL,
	`field_type` text NOT NULL,
	`options` text DEFAULT '[]',
	`is_required` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `custom_fields_org_key_idx` ON `custom_fields` (`organization_id`,`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `custom_fields_org_external_idx` ON `custom_fields` (`organization_id`,`external_source`,`external_id`);--> statement-breakpoint
CREATE TABLE `email_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`category` text DEFAULT 'layout' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`brand_color` text DEFAULT '#2563eb' NOT NULL,
	`logo_url` text,
	`header_html` text DEFAULT '' NOT NULL,
	`body_wrapper_html` text NOT NULL,
	`footer_html` text DEFAULT '' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `email_templates_org_active_idx` ON `email_templates` (`organization_id`,`is_active`);--> statement-breakpoint
CREATE TABLE `saved_replies` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mailbox_id` text,
	`team_id` text,
	`name` text NOT NULL,
	`subject` text,
	`body_html` text NOT NULL,
	`variables_used` text DEFAULT '[]',
	`usage_count` integer DEFAULT 0 NOT NULL,
	`created_by_user_id` text,
	`is_archived` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `saved_replies_org_mailbox_idx` ON `saved_replies` (`organization_id`,`mailbox_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`color` text DEFAULT '#64748b' NOT NULL,
	`description` text,
	`conversations_count` integer DEFAULT 0 NOT NULL,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_org_slug_idx` ON `tags` (`organization_id`,`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `tags_org_external_idx` ON `tags` (`organization_id`,`external_source`,`external_id`);--> statement-breakpoint
CREATE TABLE `kb_article_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`article_id` text NOT NULL,
	`revision_number` integer NOT NULL,
	`title` text NOT NULL,
	`content_html` text NOT NULL,
	`content_json` text,
	`editor_user_id` text,
	`change_summary` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`article_id`) REFERENCES `kb_articles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`editor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `kb_revisions_article_num_idx` ON `kb_article_revisions` (`article_id`,`revision_number`);--> statement-breakpoint
CREATE TABLE `kb_articles` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`knowledge_base_id` text NOT NULL,
	`collection_id` text,
	`category_id` text,
	`title` text NOT NULL,
	`slug` text NOT NULL,
	`excerpt` text,
	`content_html` text DEFAULT '' NOT NULL,
	`content_json` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`visibility` text DEFAULT 'public' NOT NULL,
	`seo_title` text,
	`seo_description` text,
	`keywords` text DEFAULT '[]',
	`related_article_ids` text DEFAULT '[]',
	`author_user_id` text,
	`last_editor_user_id` text,
	`approved_by_user_id` text,
	`views_count` integer DEFAULT 0 NOT NULL,
	`unique_visitors_count` integer DEFAULT 0 NOT NULL,
	`linked_in_conversations_count` integer DEFAULT 0 NOT NULL,
	`helpful_count` integer DEFAULT 0 NOT NULL,
	`not_helpful_count` integer DEFAULT 0 NOT NULL,
	`scheduled_publish_at` integer,
	`published_at` integer,
	`external_source` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`knowledge_base_id`) REFERENCES `knowledge_bases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`collection_id`) REFERENCES `kb_collections`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`category_id`) REFERENCES `kb_categories`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`last_editor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`approved_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_articles_kb_slug_idx` ON `kb_articles` (`knowledge_base_id`,`slug`);--> statement-breakpoint
CREATE INDEX `kb_articles_org_status_vis_idx` ON `kb_articles` (`organization_id`,`status`,`visibility`);--> statement-breakpoint
CREATE TABLE `kb_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`article_id` text NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`storage_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`article_id`) REFERENCES `kb_articles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_attachments_article_idx` ON `kb_attachments` (`article_id`);--> statement-breakpoint
CREATE TABLE `kb_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`knowledge_base_id` text NOT NULL,
	`collection_id` text,
	`parent_category_id` text,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`icon` text DEFAULT 'Folder',
	`sort_order` integer DEFAULT 0 NOT NULL,
	`visibility` text DEFAULT 'public' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`knowledge_base_id`) REFERENCES `knowledge_bases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`collection_id`) REFERENCES `kb_collections`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_categories_kb_slug_idx` ON `kb_categories` (`knowledge_base_id`,`slug`);--> statement-breakpoint
CREATE TABLE `kb_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`knowledge_base_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`icon` text DEFAULT 'BookOpen',
	`sort_order` integer DEFAULT 0 NOT NULL,
	`visibility` text DEFAULT 'public' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`knowledge_base_id`) REFERENCES `knowledge_bases`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_collections_kb_slug_idx` ON `kb_collections` (`knowledge_base_id`,`slug`);--> statement-breakpoint
CREATE TABLE `kb_feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`article_id` text NOT NULL,
	`is_helpful` integer NOT NULL,
	`comment` text,
	`visitor_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`article_id`) REFERENCES `kb_articles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_feedback_org_article_idx` ON `kb_feedback` (`organization_id`,`article_id`);--> statement-breakpoint
CREATE TABLE `kb_search_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`knowledge_base_id` text NOT NULL,
	`query` text NOT NULL,
	`results_count` integer DEFAULT 0 NOT NULL,
	`clicked_article_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`knowledge_base_id`) REFERENCES `knowledge_bases`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_search_logs_org_results_idx` ON `kb_search_logs` (`organization_id`,`results_count`,`created_at`);--> statement-breakpoint
CREATE TABLE `knowledge_bases` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`custom_domain` text,
	`brand_color` text DEFAULT '#2563eb',
	`hero_title` text DEFAULT 'How can we help you today?',
	`hero_subtitle` text,
	`contact_support_enabled` integer DEFAULT true NOT NULL,
	`default_visibility` text DEFAULT 'public' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_bases_org_slug_idx` ON `knowledge_bases` (`organization_id`,`slug`);--> statement-breakpoint
CREATE TABLE `workflow_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`workflow_id` text NOT NULL,
	`step_order` integer DEFAULT 0 NOT NULL,
	`action_type` text NOT NULL,
	`action_payload` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workflow_actions_wf_order_idx` ON `workflow_actions` (`workflow_id`,`step_order`);--> statement-breakpoint
CREATE TABLE `workflow_conditions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`workflow_id` text NOT NULL,
	`group_index` integer DEFAULT 0 NOT NULL,
	`parent_group_index` integer,
	`logical_operator` text DEFAULT 'AND' NOT NULL,
	`field` text NOT NULL,
	`operator` text NOT NULL,
	`value` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workflow_conditions_wf_idx` ON `workflow_conditions` (`workflow_id`);--> statement-breakpoint
CREATE TABLE `workflow_execution_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`execution_id` text NOT NULL,
	`step_order` integer NOT NULL,
	`action_type` text NOT NULL,
	`status` text NOT NULL,
	`details` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`execution_id`) REFERENCES `workflow_executions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workflow_exec_logs_exec_idx` ON `workflow_execution_logs` (`execution_id`);--> statement-breakpoint
CREATE TABLE `workflow_executions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`workflow_id` text NOT NULL,
	`workflow_version` integer DEFAULT 1 NOT NULL,
	`conversation_id` text NOT NULL,
	`triggering_event_id` text,
	`idempotency_key` text NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`recursion_depth` integer DEFAULT 0 NOT NULL,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`executed_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`triggering_event_id`) REFERENCES `conversation_events`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workflow_executions_idempotency_idx` ON `workflow_executions` (`organization_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `workflow_executions_org_wf_idx` ON `workflow_executions` (`organization_id`,`workflow_id`,`executed_at`);--> statement-breakpoint
CREATE TABLE `workflows` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`version` integer DEFAULT 1 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`trigger_type` text NOT NULL,
	`execution_order` integer DEFAULT 100 NOT NULL,
	`run_once_per_conversation` integer DEFAULT false NOT NULL,
	`delay_seconds` integer DEFAULT 0 NOT NULL,
	`total_executions_count` integer DEFAULT 0 NOT NULL,
	`failed_executions_count` integer DEFAULT 0 NOT NULL,
	`last_executed_at` integer,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `workflows_org_trigger_active_idx` ON `workflows` (`organization_id`,`trigger_type`,`is_active`,`execution_order`);--> statement-breakpoint
CREATE TABLE `business_holidays` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`business_hours_id` text NOT NULL,
	`name` text NOT NULL,
	`holiday_date` text NOT NULL,
	`is_recurring_annually` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_hours_id`) REFERENCES `business_hours`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `business_holidays_bh_date_idx` ON `business_holidays` (`business_hours_id`,`holiday_date`);--> statement-breakpoint
CREATE TABLE `business_hour_intervals` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`business_hours_id` text NOT NULL,
	`day_of_week` integer NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`is_working_day` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_hours_id`) REFERENCES `business_hours`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `business_hour_intervals_bh_day_idx` ON `business_hour_intervals` (`business_hours_id`,`day_of_week`);--> statement-breakpoint
CREATE TABLE `business_hours` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`is_24x7` integer DEFAULT false NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `business_hours_org_idx` ON `business_hours` (`organization_id`);--> statement-breakpoint
CREATE TABLE `conversation_sla_tracking` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`sla_policy_id` text,
	`sla_policy_version` integer DEFAULT 1 NOT NULL,
	`policy_snapshot` text NOT NULL,
	`first_response_due_at` integer,
	`first_response_met_at` integer,
	`first_response_breached` integer DEFAULT false NOT NULL,
	`next_response_due_at` integer,
	`next_response_breached` integer DEFAULT false NOT NULL,
	`resolution_due_at` integer,
	`resolution_met_at` integer,
	`resolution_breached` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'on_track' NOT NULL,
	`escalation_level` text DEFAULT 'none' NOT NULL,
	`paused_at` integer,
	`accumulated_pause_seconds` integer DEFAULT 0 NOT NULL,
	`breached_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sla_policy_id`) REFERENCES `sla_policies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conv_sla_tracking_conv_idx` ON `conversation_sla_tracking` (`conversation_id`);--> statement-breakpoint
CREATE INDEX `conv_sla_tracking_org_status_due_idx` ON `conversation_sla_tracking` (`organization_id`,`status`,`first_response_due_at`,`next_response_due_at`,`resolution_due_at`);--> statement-breakpoint
CREATE INDEX `conv_sla_tracking_org_status_conv_idx` ON `conversation_sla_tracking` (`organization_id`,`status`,`conversation_id`);--> statement-breakpoint
CREATE INDEX `conv_sla_tracking_org_created_idx` ON `conversation_sla_tracking` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sla_conditions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sla_policy_id` text NOT NULL,
	`field` text NOT NULL,
	`operator` text NOT NULL,
	`value` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sla_policy_id`) REFERENCES `sla_policies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sla_conditions_policy_idx` ON `sla_conditions` (`sla_policy_id`);--> statement-breakpoint
CREATE TABLE `sla_events` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`sla_tracking_id` text NOT NULL,
	`event_type` text NOT NULL,
	`target_type` text,
	`details` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sla_tracking_id`) REFERENCES `conversation_sla_tracking`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sla_events_org_conv_idx` ON `sla_events` (`organization_id`,`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sla_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`version` integer DEFAULT 1 NOT NULL,
	`business_hours_id` text,
	`priority_order` integer DEFAULT 100 NOT NULL,
	`pause_when_pending` integer DEFAULT true NOT NULL,
	`at_risk_threshold_percent` integer DEFAULT 75 NOT NULL,
	`team_lead_escalation_percent` integer DEFAULT 90 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_hours_id`) REFERENCES `business_hours`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `sla_policies_org_active_order_idx` ON `sla_policies` (`organization_id`,`is_active`,`priority_order`);--> statement-breakpoint
CREATE TABLE `sla_targets` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sla_policy_id` text NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`first_response_minutes` integer NOT NULL,
	`next_response_minutes` integer NOT NULL,
	`resolution_minutes` integer NOT NULL,
	`use_business_hours` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sla_policy_id`) REFERENCES `sla_policies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sla_targets_policy_priority_idx` ON `sla_targets` (`sla_policy_id`,`priority`);--> statement-breakpoint
CREATE TABLE `device_push_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`expo_push_token` text NOT NULL,
	`platform` text NOT NULL,
	`device_name` text,
	`last_seen_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_push_tokens_token_idx` ON `device_push_tokens` (`expo_push_token`);--> statement-breakpoint
CREATE INDEX `device_push_tokens_org_user_idx` ON `device_push_tokens` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `notification_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`event_preferences` text DEFAULT '{"new_conversation":{"inApp":true,"email":false},"assigned":{"inApp":true,"email":false},"mentioned":{"inApp":true,"email":false},"customer_reply":{"inApp":true,"email":false},"sla_warning":{"inApp":true,"email":false},"sla_breach":{"inApp":true,"email":false},"mailbox_error":{"inApp":true,"email":false}}',
	`quiet_hours_enabled` integer DEFAULT false NOT NULL,
	`quiet_hours_start` text DEFAULT '22:00',
	`quiet_hours_end` text DEFAULT '08:00',
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_prefs_org_user_idx` ON `notification_preferences` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`recipient_user_id` text NOT NULL,
	`conversation_id` text,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`action_url` text,
	`is_read` integer DEFAULT false NOT NULL,
	`read_at` integer,
	`email_sent` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipient_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notifications_org_user_read_idx` ON `notifications` (`organization_id`,`recipient_user_id`,`is_read`,`created_at`);--> statement-breakpoint
CREATE TABLE `csat_responses` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`survey_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`agent_user_id` text,
	`rating` integer NOT NULL,
	`comment` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`survey_id`) REFERENCES `csat_surveys`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `csat_responses_survey_idx` ON `csat_responses` (`survey_id`);--> statement-breakpoint
CREATE INDEX `csat_responses_org_agent_idx` ON `csat_responses` (`organization_id`,`agent_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `csat_responses_org_created_idx` ON `csat_responses` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `csat_surveys` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`customer_id` text,
	`assigned_user_id` text,
	`token` text NOT NULL,
	`sent_at` integer NOT NULL,
	`responded_at` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `csat_surveys_token_idx` ON `csat_surveys` (`token`);--> statement-breakpoint
CREATE INDEX `csat_surveys_org_conv_idx` ON `csat_surveys` (`organization_id`,`conversation_id`);--> statement-breakpoint
CREATE TABLE `report_exports` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`report_type` text NOT NULL,
	`format` text DEFAULT 'csv' NOT NULL,
	`filters` text DEFAULT '{}',
	`status` text DEFAULT 'completed' NOT NULL,
	`storage_key` text,
	`requested_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `report_exports_org_created_idx` ON `report_exports` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `report_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`report_type` text NOT NULL,
	`frequency` text NOT NULL,
	`recipient_emails` text NOT NULL,
	`filters` text DEFAULT '{}',
	`is_active` integer DEFAULT true NOT NULL,
	`last_sent_at` integer,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `report_schedules_org_idx` ON `report_schedules` (`organization_id`);--> statement-breakpoint
CREATE TABLE `report_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`snapshot_date` text NOT NULL,
	`mailbox_id` text,
	`agent_user_id` text,
	`metrics` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `report_snapshots_org_date_mailbox_idx` ON `report_snapshots` (`organization_id`,`snapshot_date`,`mailbox_id`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text,
	`actor_user_id` text,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text,
	`ip_address` text,
	`user_agent` text,
	`metadata` text DEFAULT '{}',
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `audit_logs_org_created_idx` ON `audit_logs` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_org_action_idx` ON `audit_logs` (`organization_id`,`action`);--> statement-breakpoint
CREATE TABLE `background_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`queue_name` text NOT NULL,
	`organization_id` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 3 NOT NULL,
	`run_at` integer NOT NULL,
	`locked_at` integer,
	`completed_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `background_jobs_status_run_idx` ON `background_jobs` (`status`,`run_at`);--> statement-breakpoint
CREATE INDEX `background_jobs_org_queue_idx` ON `background_jobs` (`organization_id`,`queue_name`,`status`);--> statement-breakpoint
CREATE TABLE `integration_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`provider` text NOT NULL,
	`operation` text NOT NULL,
	`status` text NOT NULL,
	`status_code` integer,
	`request_summary` text,
	`error_message` text,
	`duration_ms` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `integration_logs_org_provider_created_idx` ON `integration_logs` (`organization_id`,`provider`,`created_at`);--> statement-breakpoint
CREATE TABLE `migration_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`source_platform` text NOT NULL,
	`mode` text DEFAULT 'full' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`progress` text DEFAULT '{"mailboxesImported":0,"customersImported":0,"conversationsImported":0,"messagesImported":0,"kbArticlesImported":0}',
	`error_log` text DEFAULT '[]',
	`started_by_user_id` text,
	`started_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`started_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `migration_jobs_org_status_idx` ON `migration_jobs` (`organization_id`,`status`);--> statement-breakpoint
CREATE TABLE `outbox_events` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`queue_name` text NOT NULL,
	`event_type` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`processed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `outbox_events_pending_idx` ON `outbox_events` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `outbox_events_org_status_idx` ON `outbox_events` (`organization_id`,`status`);--> statement-breakpoint
CREATE TABLE `system_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`description` text,
	`updated_by_user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `system_settings_org_key_idx` ON `system_settings` (`organization_id`,`key`);