# GTH Command Center: read this before changing anything

Omar's CRM for Grow The Hype. Live at https://app.growthehype.ca. Everything in it is real client data.

## Rules that never bend
- Don't break the CRM. Every change is type-checked and built before it ships, and nothing touches client data destructively. Back up a table (`create table x_backup_YYYYMMDD as select * from x`) before any bulk update.
- Nothing is sent to a client or lead without Omar's explicit yes. Agents draft into Gmail Drafts or `pending_messages`; sending happens only on his approval (voice "yes" or a tap).
- Agents bring Omar only work that's ready to send, never a draft to review (Dec 17, 2026). Every agent draft goes through `makeReady` in `ready.ts`: the agent's own check, Iris, the agent fixes what she found, Iris again (two fix rounds). A draft that still fails stays internal (`pending_messages.status = 'held'`, never listed for Omar) and its lesson is filed. Task questions are only for things Omar alone knows (8 open at most); anything the team can check or do stays a task.
- No secrets in code, chat or logs. Keys live in Supabase Vault or Vercel env. Never print `vault.decrypted_secrets` values.
- Canadian spelling, no dashes as punctuation, no AI phrasing, never invent facts. Every statistic must be Canadian and verified at the source.
- Never open files that could hold Omar's SIN.

## Stack and shipping
- React + Vite + Zustand frontend (`src/`), Vercel functions (`api/`, voice.ts has maxDuration 300), Supabase project `lihziucupctxwayijeoc`.
- Checks before every commit:
  - API: `npx tsc --noEmit --skipLibCheck --module esnext --moduleResolution bundler --target es2022 --esModuleInterop api/voice.ts api/hosting.ts` (ignore the known `recap.ts:260` error)
  - Frontend: `npx tsc --noEmit -p tsconfig.app.json` (known errors to ignore: AiPanel.tsx, Sidebar.tsx(101), supabase.ts, Dashboard.tsx(424), Invoices.tsx(73))
  - `npx vite build`
- `main` deploys to production on push. Poll: `gh api "repos/growthehype/gth-command-center-web/deployments?sha=$(git rev-parse HEAD)"` until the status is `success`.
- Unattended or risky work goes on a branch with a pull request (Vercel makes a preview), never straight to `main`.
- Live tests from Supabase SQL: `net.http_post` to `/api/voice` with header `x-agent-token` read from Vault inside the SQL (never copy the token out). Agent-token calls are read-only for tools. Read results from `net._http_response`.
- Render check for the Jarvis screen: a temporary `preview-jarvis.html` + `src/__preview.tsx` rendering `<Jarvis/>`, run vite with `VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_ANON_KEY=dummy`, screenshot with Playwright at 1440x900 and 412x915. Delete both files before committing.

## How the AI team learns (api/agent/_lib/coaching.ts)
- Agents: Fatima (calendar), Amara (finance), Carlos (creative), Leo (business development), Nia (inbox and emails), Kenji (tech), Zara (accounts), Iris (quality), Jarvis (voice), and `team` = Claude working in Omar's chats.
- The crew is "Ocean's Nine" (Dec 23, 2026) and these are now the agents' names everywhere Omar sees or hears them (the Jarvis screen, Jarvis's voice, reports, tool text): Booker T. (fatima), Penny Lane (amara), Brandsy (carlos), Leads Zeppelin (leo), Reply Charles (nia), Uptime Funk (kenji), Client Eastwood (zara), Notorious Q.C. (iris). Jarvis stays Jarvis, with The Hypefather as his crew name. The ids in code and the database stay the old lowercase first names; the old first names are kept as `first` in `TEAM` (team.ts) so Omar saying one still finds the agent. Display names live in `NICK` (AgentAvatar.tsx) and `TEAM` (team.ts); change both together. Iris's `agentFor` maps the new names back to ids.
- The office runs 24 hours: nobody goes home (plan() in sim.ts has night desk work, coffee runs and a late ping pong game). Snax, Omar's blue merle corgi (VP of Barketing), wanders the office in 3D (`snax()` and `stepDog()` in engine.ts).
- Iris (`quality.ts`) reviews client-facing work; each catch becomes a lesson in `qa_lessons` for the agent responsible (`agentFor` maps role names like "email writer" to a real agent). Agents read their lessons with `lessonsFor`.
- Nightly (`team_nightly`, 10:40 UTC): scores in `agent_scores`, lessons from Omar's edits to agent drafts (`agent_drafts`), lessons that didn't help are retired (Omar's own rules never are), helpers (a critic) hired or let go in `agent_helpers`. Sundays Iris writes playbooks (`agent_playbooks`) and switches one on only if it beats the current one on recent real work.
- Only up: `ratchet` saves each agent's best version (3-night average: its lessons, playbook, helpers). Two nights 8+ points under its best and that version is fired: rolled back to the best one (Omar's rules untouched). A second slip within two weeks also gets a fresh playbook from Iris, live only if it tests better. Helpers that lower a score are let go after 3 days.
- Jarvis's own exam: `jarvis-eval.ts`, 30 questions nightly (10:10 UTC), lessons in settings `jarvis_eval_lessons`.

## Lessons learned the hard way (add to this list when something bites)
- The writing model thinks before answering by default. On a small `max_tokens` budget the thinking can use it all and return no text. `askClaude` turns thinking off for jobs of 2000 tokens or less (falls back to low effort), so keep it that way.
- `askClaude` heals rejected request fields (thinking, output_config, temperature) in up to three rounds. One round wasn't enough: a call needing two fixes failed, and Iris held work she couldn't review. Keep the loop.
- Plain voice questions run with low effort: it was faster and scored better on the exam than full thinking.
- Never let the model work out weekdays. Write them into the data ("Tue Dec 22") or give a list of days.
- Gmail `internalDate` from `searchMessageMeta` is an ISO string, not milliseconds.
- `listEvents` gives all-day events a `date`, no `start`. Filter by `e.date`, not by parsing `start`.
- The inbox job must ignore DRAFT messages, or Omar's own drafts look like client emails.
- Tool results are sliced to about 12k characters: put money and urgent items first in any overview.
- iOS needs speech recognition started synchronously inside the tap. Android in desktop mode (Galaxy Fold) reports a Linux user agent with touch: use `src/lib/device.ts`.
- The service worker deletes every cache except its own on update; keep the `jarvis-lines` cache exempt.
- Every email body must be identical to what Gmail writes when Omar types: `EMAIL_TEXT_STYLE` in gmail-server.ts is his Gmail default (`font-family:arial,sans-serif;font-size:small;color:rgb(0,0,0)`, Arial Normal = 13px, black) and `gmailBody` copies Gmail's markup (`<div dir="ltr"><div>` then one `<div class="gmail_default" style=...>` per line, `<br>` for a blank line). Never put the look only on <body>: Gmail drops <body> styles when it opens a draft. Don't change the size or font without changing his Gmail default too. Drafting through the Gmail connector in a chat: use the same markup.
- Drive times (`traffic.ts`) use Google's Routes API with TRAFFIC_AWARE (billed as Routes Pro: 5,000 free a month, then US$10 per 1,000). Answers are cached 5 minutes and Jarvis stops at 100 lookups a day. The key is `maps_key` in Vault; home address is settings `jarvis_home`.
- Jarvis gets Omar's location from the browser (`src/lib/here.ts`, free, no key) with each question as `here`; drive_time, heading_out and weather start from it, and "home" resolves to settings `jarvis_home`. It is used for that answer only: never store it.
- A single Supabase select stops at 1,000 rows. The lead finder's duplicate check read only the first 1,000 leads, so it re-added the same businesses every day (10,477 copies, cleaned Dec 18, 2026; backup `outreach_leads_backup_20261218`). Page through with `.range()` for any full-table check. `outreach_leads` now refuses a second copy of a place for the same agent (unique user_id, agent_config_id, google_place_id).
- Jarvis finds leads by sound: `find_lead` (lead-lookup.ts) calls `jarvis_find_leads` in the database (pg_trgm plus double metaphone), so "hi doe pizza" finds High Dough. It also lists what the agents found by period, kind of business and stage.
- The Meta token Jarvis uses is read-only and was refused by Meta on Dec 6, 2026 ("API access blocked"). `meta_live` reports that instead of serving stale numbers.
- The lead finder had no chain filter, so it added Boston Pizza, Tim Hortons, Edward Jones and the like (head office runs their marketing; Omar has no chance there). `chains.ts` now skips known chains and any brand already found at 3 places before insert. Agents and advisors at a brokerage ("Henry Gill - Dominion Lending Centres") still count as leads. 176 chain leads were set to stage 'skipped' on Dec 18, 2026 (backup `outreach_leads_chains_backup_20261218`); `find_lead` lists leave 'skipped' out unless asked.
- The agent sheet flickered on Omar's phone (Dec 22, 2026): stacked `backdrop-filter` blurs over the moving background glow make Android Chrome redraw every layer each frame. On touch screens Jarvis panels are solid (no blur), the rotating glow is off, and sheets sit on a fixed layer with a plain scrim. Don't add backdrop blur to Jarvis on phones. The Fold opened up reports a fine pointer with hover, so media queries miss it: touch rules hang off `.jv.is-touch` (from `IS_TOUCH_DEVICE`). Big screens there drop tiles (blank patches) when too many large layers composite: no blur, no giant glow layers, no infinite SVG animations, no huge shadows on touch.
- The Jarvis Office view (Dec 2026) has a 3D office (`src/components/jarvis/office/engine.ts`, three.js, loaded only when the view opens) and the 2D SVG office (`Office.tsx`); both share the floor plan and office hours in `office/sim.ts`. Phones get no shadows, no bloom, 30 fps and a lower resolution; the engine drops resolution if frames run slow, then switches to 2D (saved in localStorage `gth_office_mode`). It pauses while an agent sheet is open or the tab is hidden. Keep it that way on the Fold.
