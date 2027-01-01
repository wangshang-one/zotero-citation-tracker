pref-check-mode-heading = Citation checks:
pref-manual-check =
    .label = Manual check
pref-automatic-check =
    .label = Automatic check
pref-check-frequency = Check frequency:
pref-frequency-6-hours =
    .label = Every 6 hours
pref-frequency-12-hours =
    .label = Every 12 hours
pref-frequency-daily =
    .label = Every day
pref-frequency-3-days =
    .label = Every 3 days
pref-frequency-weekly =
    .label = Every week
pref-openalex-heading = OpenAlex Connection
pref-openalex-api-key = OpenAlex API key:
pref-openalex-check-connection =
    .label = Check Connection
pref-openalex-key-conflict = Saved OpenAlex keys have different values. Enter the key you want to use.
pref-openalex-key-unreadable = Zotero could not read the saved OpenAlex key.
pref-openalex-key-failed = Zotero could not access the saved OpenAlex key. Try again.
pref-openalex-key-save = Zotero could not save the OpenAlex key. Try again.
pref-openalex-key-remove = Zotero could not remove the saved OpenAlex key. Try again.
pref-openalex-key-left = An unreadable OpenAlex key remains in Zotero.
pref-openalex-status = Connection status:
pref-openalex-status-not-configured = API key not configured
pref-openalex-status-not-checked = Not checked
pref-openalex-status-checking = Checking OpenAlex connection…
pref-openalex-status-ready = Connected
pref-openalex-credits = Daily credits:
pref-openalex-credits-value = { $remaining } of { $limit } remaining
pref-openalex-last-checked = Last checked:
pref-openalex-next-retry = Next automatic retry:
pref-run-now =
    .label = Check Now
pref-last-check = Last citation check:
pref-not-checked = Not checked yet
pref-check-recovery-retry =
    { $count ->
        [one] One automatic check is waiting to retry. Next retry: { $time }
       *[other] { $count } automatic checks are waiting to retry. Next retry: { $time }
    }
pref-check-recovery-authentication =
    { $count ->
        [one] One check needs attention. Verify the OpenAlex API key to resume automatic checks.
       *[other] { $count } checks need attention. Verify the OpenAlex API key to resume automatic checks.
    }
pref-check-recovery-action-required =
    { $count ->
        [one] One check needs attention before it can run again.
       *[other] { $count } checks need attention before they can run again.
    }
pref-sync-heading = Supabase Connection
pref-supabase-project-url = Supabase project URL:
pref-supabase-publishable-key = Publishable key:
pref-supabase-email = Email address:
pref-supabase-password = Password:
pref-supabase-password-session-active = Password not stored — protected session active

pref-supabase-sign-out =
    .label = Sign Out

pref-sync-mode-heading = Sync mode:

pref-manual-sync-enabled =
    .label = Manual sync
pref-automatic-sync-enabled =
    .label = Automatic sync

pref-mcp-title = MCP Access
pref-mcp-source-available = Zotero Craft read interface: available. Publishing this interface does not enable external access.
pref-mcp-source-unavailable = Zotero Craft read interface: unavailable.
pref-mcp-checking = Checking the local MCP settings connection…
pref-mcp-managed = Manage the service, pairing, Zotero Craft access and client revocation in Zotero MCP Server settings.
pref-mcp-not-connected = Zotero MCP Server is not connected. Zotero Craft works independently.
pref-mcp-incompatible = Zotero MCP Server is disabled or does not provide a compatible settings link.
pref-mcp-unavailable = The MCP settings connection is unavailable.
pref-mcp-open =
    .label = Open MCP Settings

# The synchronization of the tracker store: each line says first what to do.
store-sync-stopped = Restart Zotero: the paper data has stopped working, and nothing is synchronized until then.
store-sync-working = Working…
store-sync-not-linked = Fill in the four fields and sign in: this computer is not synchronized yet.
store-sync-not-linked-unreachable = The saved sign-in could not be restored. Reopen settings to retry. This computer is not synchronized yet.
store-sync-signed-in = Click Start Synchronizing to put this computer into the account { $email }. You are signed in as { $email }, but nothing is synchronized yet.
store-sync-sign-in-again = Sign in again: nobody is signed in, and changes on this computer wait until then.
store-sync-sign-in-again-unreachable = Click Synchronize Now to retry the saved sign-in. Changes on this computer will wait until synchronization resumes.
store-sync-other-user = Sign out and sign in as { $linked }, or link this account. You are signed in as { $email }, but this computer is linked to { $linked }, so nothing is sent.
store-sync-other-user-unknown = Sign out and sign in to the account that this computer is linked to, or link this one. You are signed in as { $email }, but this computer is linked to another account, so nothing is sent.
store-sync-session-refused = Sign out and sign in again: your project no longer accepts this sign-in, and changes on this computer wait until then.
store-sync-other-document = Click Synchronize Everything Again: your account was set up anew, and this button merges the data of this computer into the new one.
store-sync-no-functions = Click Copy Setup SQL, run the copied text in the SQL Editor of your Supabase project, then click Synchronize Now.
store-sync-refused = Update Zotero Craft, or report this if it is up to date: some data was refused. Nothing is lost.
store-sync-no-answer = Synchronization could not finish. This computer will try again automatically. If this continues, check your project at Supabase. A Free project may be paused.
store-sync-no-answer-manual = Synchronization could not finish. Click Synchronize Now to try again. If this continues, check your project at Supabase. A Free project may be paused.
store-sync-differs = Click Synchronize Everything Again: this computer and the account do not hold the same.
store-sync-conflicts-stand = Click Synchronize Everything Again to try again: the citation lists of the papers named below are not synchronized. A paper that the account still holds under another OpenAlex work stays in that list.
store-sync-running = Synchronizing…
store-sync-manual = Last synchronized: { $time }
store-sync-manual-not-yet = This computer has not synchronized since Zotero started.
store-sync-not-yet = You do not need to do anything: this computer is linked, but it has not synchronized since Zotero started.
store-sync-up-to-date = Up to date. Last synchronized: { $time }
store-sync-failure-settings-locked = A synchronization setting is locked. Unlock it before changing the sign-in.
store-sync-warning-previous-login-left = Zotero could not remove the saved sign-in for the previous account.
store-sync-failure-login-conflict = The saved sign-ins for this account have different values. Sign in again.
store-sync-failure-login-unreadable = Zotero could not read the saved sign-in. Sign in again.
store-sync-failure-login-failed = Zotero could not access the saved sign-in. Try again.
store-sync-failure-login-left = An unreadable saved sign-in remains in Zotero.
store-sync-failure-sign-out = Zotero could not remove the saved sign-in, so it may be used again. Try signing out once more.
store-sync-failure-sign-in = Check the publishable key, the email address and the password: the sign-in was not accepted.
store-sync-failure-address = Copy the project URL and the publishable key from your Supabase project: one of them is not valid.
store-sync-failure-no-functions = Click Copy Setup SQL, run the copied text in the SQL Editor of your Supabase project, then try again.
store-sync-failure-no-answer = Check the project URL and your internet connection, then try again. Check your project at Supabase too. A Free project may be paused.
store-sync-failure-other = Try again: it did not work. The details are in Zotero’s error log.
store-sync-failure-fields-locked = To change the fields, sign out first.
store-sync-failure-not-linked = The link was not made, and nothing tries it again by itself.
store-sync-merge = “{ $button }” merges the data of this computer into the account in the fields above. This cannot be taken back.
store-sync-merge-automatic = “{ $button }” merges the data of this computer into the account in the fields above, which cannot be taken back. It also turns on automatic sync, which you can change below.
store-sync-action-sign-in-and-link =
    .label = Sign In and Synchronize
store-sync-action-sign-in =
    .label = Sign In
store-sync-action-link =
    .label = Start Synchronizing
store-sync-action-link-other =
    .label = Link This Account…
store-sync-now =
    .label = Synchronize Now
store-sync-again =
    .label = Synchronize Everything Again
store-sync-copy-sql =
    .label = Copy Setup SQL
store-sync-copy-sql-note = The setup SQL needs PostgreSQL 16 or newer.
store-sync-copy-sql-copied = Paste the text into the SQL Editor of your Supabase project and run it there: the setup SQL is copied.
store-sync-link-other = Put everything on this computer into the account { $email }? That includes what came from { $linked }. Changes that still wait for { $linked } will no longer reach that account. This cannot be taken back.
store-sync-link-other-unknown = Put everything on this computer into the account { $email }? That includes what came from another account. Changes that still wait for that other account will no longer reach it. This cannot be taken back.
store-sync-link-other-confirm = Link This Account
store-sync-conflicts-note = The account holds these papers under another OpenAlex work, so their citation lists stay on this computer. Their monitoring and all read marks are synchronized:
store-sync-note-no-account = Sign in to Zotero to synchronize papers of a library without a Zotero account; until then they stay on this computer.

pref-paper-title = Paper Data
pref-paper-service =
    .label = Let AI programs on this computer (Claude Code, Codex) read and enter paper data
pref-paper-port = Port:
pref-paper-new =
    .label = New Key…
pref-paper-revoke =
    .label = Revoke…
pref-paper-revoke-client = Revoke key for { $client }
pref-paper-client-name = Name this client, for example, Codex on this computer.
pref-paper-invalid-client = Enter a unique client name of 1 to { $limit } characters.
pref-paper-revoke-question = Revoke the key for { $client }? This client will lose access immediately.
pref-paper-invalid-port = Enter a whole number from 1 to 65535. The previous port setting still applies.
pref-paper-port-changed = Update the port in any clients you’ve already set up.
pref-paper-key-needs-port = Set a whole-number port from 1 to 65535 before setting up a client.
pref-paper-key-once = Zotero shows this key for { $client } once. Use the setup for that client to save the key in its settings. Create a separate key for another client.
pref-paper-claude-setup = For Claude Code, run this command in a terminal. On Windows, use PowerShell.
pref-paper-codex-setup = In { $path }, replace the existing [mcp_servers.zotero-craft-data] section with these lines. If the section is absent, add the lines at the end of the file. Then restart Codex.
pref-paper-copy-claude =
    .label = Copy Claude Code Command
pref-paper-copy-codex =
    .label = Copy Codex Configuration
pref-paper-close-key =
    .label = Close
pref-paper-copied = Copied.
pref-paper-starting = Opening paper data…
pref-paper-off = The service is off.
pref-paper-running = The service is running on port { $port }.
pref-paper-port-in-use = Another program is using this port. Choose a different port or close that program.
pref-paper-failed = The service could not start.
pref-paper-store-locked = Paper data is open elsewhere. Close the other Zotero window or program using it, then restart Zotero.
pref-paper-store-damaged = The paper data store is damaged.
pref-paper-store-newer = The paper data store needs a newer version of Zotero Craft.
pref-paper-store-no-access = The paper data store could not be opened.
pref-paper-store-disk-full = The paper data store is out of disk space.
pref-paper-unavailable = Paper data settings are unavailable.

pref-window-title = Window
pref-window-size = Window size:
pref-window-automatic =
    .label = Auto
pref-window-80 =
    .label = 80%
pref-window-90 =
    .label = 90%
pref-window-maximized =
    .label = 100%
pref-window-theme = Theme:
pref-theme-automatic =
    .label = Auto
pref-theme-light =
    .label = Light
pref-theme-dark =
    .label = Dark
