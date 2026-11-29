# Ludo League

Online Ludo for phones and computers. Play real players for coin stakes, or play offline against the computer.

## Features
- **Accounts:** log in, create an account (verified by a code sent by email) and forgot password (reset by an email code). Passwords need 8+ characters with uppercase, lowercase, a number and a symbol.
- **Classic Ludo board** with safe ★ squares, captures, extra turns on 6 / capture / reaching home, and three-6s rule.
- **20-second turn timer** with a countdown ring. When time runs out the game plays for you; online, missing 3 turns in a row loses the match.
- **Online play:** live list of who's online, invites with stakes of 200, 500, 1,000 or 2,000 coins (winner takes both), quick match, disconnect protection.
- **Season league** (like Matatu League): points, your standing, top 50, season bonuses, countdown to Wednesday 12:00 PM EAT, ticker of recent wins.
- **Offline modes:** Quick Play, Battle AI (best of 3), Classic 4 (you vs 3 bots), Pass & Play (2–4 friends on one phone).
- Daily free coins, avatars, three themes, sound effects, rules, contact.

## Setup (about 15 minutes)

### 1. Create the database (Supabase, free)
1. Go to <https://supabase.com>, sign up and click **New project**. Pick a region close to Uganda (e.g. *Frankfurt* or *Mumbai*).
2. Open **SQL Editor → New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key into [`js/config.js`](js/config.js). Also set your support email / WhatsApp number there.

### 2. Turn on email codes
1. **Authentication → Sign In / Providers → Email:** make sure **Confirm email** is on. Set the minimum password length to **8**, and set password requirements to **lowercase, uppercase, digits and symbols**.
2. **Authentication → Emails → Templates:** change both the **Confirm signup** and the **Reset password** templates so they show the code, for example:
   ```html
   <h2>Your Ludo League code</h2>
   <p>Enter this code in the app: <b style="font-size:24px">{{ .Token }}</b></p>
   <p>It expires in 1 hour. If you didn't ask for it, ignore this email.</p>
   ```
3. **Authentication → Emails → SMTP Settings:** add your own email sender. Supabase's built-in sender only delivers to your own team's addresses and a few emails per hour, so **real players won't get codes until you do this**. A free option is [Resend](https://resend.com) (or a Gmail account with an app password).
4. **Authentication → URL Configuration:** set the Site URL to your Netlify address.

### 3. Publish
Netlify deploys this repo as a static site — no build step. Push to the branch Netlify watches and it's live.

## Your data
Everything is in Supabase → **Table Editor**:
- `profiles` — every player: username, coins, points, wins, losses, avatar. You can edit coins here.
- `matches` — every online match, its stake, status and winner.
- `coin_log` — every coin change and why (welcome bonus, stake, win, daily reward…).
- Emails and logins are under **Authentication → Users**.

**End a season** (pays the bonuses in coins and resets points): run `select end_season();` in the SQL Editor. To do it automatically every Wednesday at 12:00 EAT, enable the `pg_cron` extension and run:
```sql
select cron.schedule('end-season', '0 9 * * 3', 'select public.end_season()');
```

## Files
| Path | What it is |
|---|---|
| `login.html` | Log in, create account, email code, forgot password |
| `index.html` | Lobby, online lobby and game screen |
| `js/engine.js` | Ludo rules and computer player |
| `js/board.js` | Board drawing |
| `js/game.js` | Turns, dice, 20-second timer, online sync |
| `js/app.js` | Menus, online invites, coins, leaderboards |
| `js/config.js` | Your Supabase keys and contact details |
| `supabase/schema.sql` | Database tables, security rules and functions |

## Notes
- Coins are virtual. Buying coins and withdrawals show "coming soon". Taking real money for stakes needs a payment provider and, in Uganda, a gaming licence from the Lotteries and Gaming Regulatory Board.
- Online games run between the two players' phones. The database checks stakes and payouts, but someone with technical skills could tamper with dice rolls in their own browser. If real money is ever involved, move the dice rolls to a server first.
