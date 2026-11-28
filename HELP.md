# CollabCanvas help guide

## Your home

After signing in, Home is your **Creations** dashboard. It shows your boards, recent follower/like activity, and creation/follower/like counts. Use **New board** to start a project.

## Create and share a board

1. Select **New board**, give the project a title, and choose its visibility.
2. Open the board to sketch with the whiteboard tools. Changes autosave.
3. Add references, notes, or collaborators from the board tools.
4. Use the board’s share and feedback controls to invite people to follow or comment.

Public boards can appear in discovery. Unlisted boards are available to people with the link. Private boards are visible only to you. Check visibility before sharing a link.

## Followers, likes, and notifications

The home dashboard counts your creations, followers, and likes. “New followers” and “new likes” cover the latest 30 days. The **New followers & likes** list links to recent activity. The Inbox contains older notifications and other account updates.

## Content checks

Canvas text is scanned when it is saved, including on private boards. Swearing and explicit or inappropriate language is blocked from the canvas. Some image uploads are also checked locally for potential nudity; this heuristic can miss content and can flag ordinary images. Automated checks can make mistakes, so use the report flow if content needs human review.

## Staff moderation

Staff can open **Staff panel → Moderation & audit log**. Search for a user, select the target, optionally select up to five witnesses, choose an action, and enter a reason. The panel records mutes, unmutes, kicks, bans, unbans, moderation removals, report resolutions, and staff role changes.

- **Mute** blocks chat posting until the selected duration expires.
- **Kick** signs the user out of current sessions; it does not prevent them from signing in again.
- **Ban** blocks sign-in until an admin unbans the account.
- Only admins can ban or unban. The staff action form protects staff/admin accounts; admins manage staff roles separately.

Audit records are saved in the app’s SQLite database before webhook delivery. To send copies to Discord, create a Discord webhook and set `MOD-WEBHOOK` in the private `.env` file. On a hosting environment that disallows hyphens in variable names, use `MOD_WEBHOOK` instead. Restart the app after changing it. A missing or unreachable webhook does not erase the saved log; pending notifications retry when delivery is available.


## Troubleshooting

**I cannot see a board.** Ask the owner to confirm its visibility and that your account has access. Private boards are not public links.

**A canvas save was rejected.** Remove the flagged text and save again. If you believe the scanner made a mistake, report the issue to the CollabCanvas team without sharing private board content publicly.


**I need to report content or conduct.** Use the report action on the relevant board, comment, or chat message. Include a concise explanation; staff can review it in the staff/admin panel.
