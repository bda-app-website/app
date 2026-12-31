# Prarthana Bhavan members app

The church app at **app.prarthanabhavan.com**. People sign in with Google and see:
- their name and the word for today,
- the next meeting,
- every church app (Bible Quiz, Songbook, BDA, Music Class, Library, Videos),
- the calendar.

It works in English, Kannada, Hindi and Telugu. It can be installed on the phone, and it sends church notifications.

## What is in this folder

- `public/`: the app itself (index.html, verses.js, sw.js, icons).
- `src/worker.mjs`: the small server for notifications. It also checks for Bible Quiz reminders every 15 minutes.
- `wrangler.jsonc`: the Cloudflare settings. The name is `app`.

## 1. GitHub

1. On github.com, tap **+**, then **New repository**. Name it `app` and choose **Private** (or Public, either works). Tap **Create repository**.
2. Tap **uploading an existing file**. Unzip `app.zip` on your computer and drag in everything inside it: `public`, `src`, `wrangler.jsonc` and `README.md`. Keep the folders as they are.
3. Tap **Commit changes**.

## 2. Cloudflare

1. Open **Workers & Pages**, tap **Create**, then **Import a repository**. Choose the `app` repository.
2. Keep the project name as `app`, then tap **Deploy**. Cloudflare reads `wrangler.jsonc` by itself.
3. Open the new `app` project, go to **Settings**, then **Domains & Routes**. Tap **Add**, choose **Custom domain** and type `app.prarthanabhavan.com`.

## 3. Firebase: sign-in (project prarthana-bhavan)

1. Go to **Authentication**, then **Sign-in method**. Turn on **Google**.
2. Go to **Authentication**, then **Settings**, then **Authorized domains**. Add `app.prarthanabhavan.com`.

## 4. Notifications: two keys

**Key A, the Web Push key (VAPID)**
1. In Firebase, tap the gear icon, then **Project settings**, then the **Cloud Messaging** tab.
2. Under **Web Push certificates**, tap **Generate key pair**.
3. Copy the long key it shows.
4. In Cloudflare, open the `app` project, then **Settings**, then **Variables and Secrets**. Tap **Add**, type **Text**, name `VAPID_KEY`. Paste the key and save.

**Key B, the service account (keep this one private)**
1. In Firebase, open **Project settings**, then the **Service accounts** tab.
2. Tap **Generate new private key**. A small `.json` file downloads.
3. Open that file in a text editor and copy everything in it.
4. In Cloudflare, go to **Variables and Secrets** again. Tap **Add**, type **Secret**, name `FIREBASE_SERVICE_ACCOUNT`. Paste everything and save.
5. Delete the downloaded file from your computer afterwards.

If Firebase ever says the **Cloud Messaging API (V1)** is disabled, open the Cloud Messaging tab and enable it.

## 5. Homepage update

Upload the new homepage files from `home-update.zip` to the `home` repository. They add:
- the **Notifications** tab in prarthanabhavan.com/admin, which only the owner account sees,
- "Cancelled" showing on the website,
- the prarthanabhavan.com/app link.

## How notifications work

- **For members:** the home screen shows "Get church updates" with a **Turn on** button. They can also turn notifications on or off in More, then Settings. On iPhone, the app must first be added to the Home Screen.
- **Cancel a meeting (only the owner):** go to prarthanabhavan.com/admin, then **Notifications**. Choose the meeting and the date, and add a note if you like. Everyone gets a message straight away, for example "No Bible Study tomorrow". The website and the app show that meeting as cancelled for that date. **Undo** brings it back.
- **Send a notification (only the owner):** on the same page, type a title and a message and choose what opens when people tap it.
- **Bible Quiz reminders (automatic):** on any day with a quiz in the Bible Quiz calendar, everyone gets a reminder at 6 pm with the quiz name and time. The time is read from the quiz, for example "Hebrews Chapter 5 at 9:30 pm". If a quiz starts before 8 pm, the reminder comes 2 hours before it. When there is no quiz that day, no reminder is sent.
- **Language:** each phone gets messages in its chosen app language: English, Kannada, Hindi or Telugu.
- **Who can send:** only `matthewperike@gmail.com`, the homepage owner. To change this, add a Text variable `OWNER_EMAILS` in Cloudflare with the email (or several, separated by commas).
