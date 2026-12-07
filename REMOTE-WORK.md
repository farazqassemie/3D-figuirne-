# Working on the figurine website from another computer or your phone

A short, step-by-step guide for the owner. Read PROJECT.md for everything else; section 0.5 there is "Where we left off".

## The idea in one line
The code lives on GitHub. Railway puts whatever is on the `main` branch live within about 4 minutes. Claude edits the code, tests it, and (after you say yes) pushes it. You never edit on GitHub yourself.

## One-time setup on the other computer (about 10 minutes)
1. Install the **Claude desktop app** and sign in with the same Claude account. (Already done.)
2. Install **Node.js** (LTS) from nodejs.org. Git installs itself on a Mac the first time it's needed.
3. In the Claude app, open the **Code** tab, pick any folder (for example Desktop), and say:
   > Clone https://github.com/farazqassemie/3D-figuirne-.git, sign me in to GitHub so you can push, then open that folder and read PROJECT.md.
4. A browser window opens once for the GitHub sign-in. Approve it with the GitHub account that can push to the project.
5. Test that it works (no changes are made): ask
   > What are the current print prices?
   It should answer: 3 to 8 inches, $129 to $529.

You do **not** need the `.env` file or any keys. The live site keeps its keys in Railway → Variables.

## Every time you start working
- First message: **"Pull the latest code first, then read PROJECT.md section 0.5."**
- Ask for the change in plain words. Claude tests it and asks **"push live?"**. Say yes.
- Use one computer at a time, and make sure changes are pushed before you switch.

## Working from your phone (Remote Control)
- Leave the other computer **on, plugged in, with sleep turned off**.
- In that computer's Claude Code session, turn on **Remote Control**.
- On your phone, open the Claude app and continue that session. The computer does the work.
- Test it once before you leave: ask "What are the current print prices?" from your phone.

## Emergency: the site broke after an update (1 minute, no Claude needed)
1. Open **railway.com** (works on a phone) → project **3D-figuirne-** → **Deployments**.
2. On the last deployment that worked, tap **⋯ → Redeploy**.
3. The site goes back to that version. Customer data and payments are not affected.

## Where to see things (keep your admin link in a password manager)
| What | Where |
|---|---|
| Payments, customer emails, CSV export | `https://3d-figuirne-production.up.railway.app/sales.html?token=YOUR_ADMIN_TOKEN` |
| Models made, 3D files bought, print orders (ship-by date) | `https://3d-figuirne-production.up.railway.app/admin.html?token=YOUR_ADMIN_TOKEN` |
| Money, refunds, shipping invoices | Square Dashboard (Transactions, Invoices) |
| New print order alerts, customer replies | team@3dhqsd.com inbox |
| Is the site running? Logs, settings | railway.com → 3D-figuirne- |
| Emails sent to customers | resend.com → Emails |

`YOUR_ADMIN_TOKEN` is the `ADMIN_TOKEN` value in Railway → Variables. Never paste it into a chat.

## Accounts you should be able to sign in to from your phone (turn on 2-step login for each)
GitHub · Railway · Square · Resend · the team@3dhqsd.com inbox (Google) · Squarespace (the domain, Kamyar's account) · Claude

## Rules Claude follows on this project (also in PROJECT.md)
- No paid AI generations or real payments in tests without your OK; it uses the free mock test kit.
- It asks before every push to the live site.
- It never reads or shows secrets (`.env`, keys, the admin token).
