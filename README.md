# Loop — Local Skill Swap

A skill exchange app using Firebase Authentication and Firestore. Signed-in users can share skill listings and send swap requests; saved skills and profile preferences stay in the browser's `localStorage`.

## Run

Open `index.html` in any modern browser, or start a local server:

```powershell
python -m http.server 8000
```

Then visit `http://localhost:8000`.

## Enable Firebase login

The app supports email/password and Google sign-in after a one-time Firebase setup:

1. Create a project at [Firebase Console](https://console.firebase.google.com/).
2. In **Project settings > Your apps**, choose **Web** (`</>`) and register the app.
3. Copy the `apiKey`, `authDomain`, `projectId`, and `appId` values into `firebase-config.js`.
4. Open **Authentication > Sign-in method**, then enable **Email/Password** and **Google**.
5. In the Google provider settings, choose a support email.
6. Add `localhost` to **Authentication > Settings > Authorized domains**. If the app is hosted elsewhere later, add that domain too.

Firebase web configuration is public client configuration, not an administrator secret. Keep service-account keys and admin credentials out of this project.

## Enable shared skill listings

1. In Firebase Console, open **Build > Firestore Database** and create a database in production mode. Choose the database location carefully; it cannot be changed later.
2. Open the database **Rules** tab, replace its contents with `firestore.rules`, and publish the rules. Do not use test-mode rules for production.
3. In your profile, save your first and last name. Older listings are hidden until you update each one in **Profile > Older listings** and select its location again. For older browser-only listings, use the same browser and origin where they were created. `file://`, `localhost`, and the hosted site have separate browser storage.

Only signed-in users can read listings. Listings and new pending requests include first names; full names are stored separately and shared only with accepted swap participants. Older pending requests remain visible to their participants and can contain full names from the previous version. Only the owner can create or delete their listing; updates are not supported. Swap requests, messages, and calendars are visible only to the sender and recipient; only the recipient can accept or decline a request. For an accepted swap, participants mark unavailable days or time ranges on a shared calendar. Profile settings can also store daily or weekly unavailable times across swaps; these repeat in the time zone used when they were added and are visible to participants in accepted swaps. During clock changes, blocked intervals may be extended to avoid scheduling conflicts. Either participant can propose a time and duration outside those ranges; the other person must confirm it. Adding an overlapping unavailable time clears the proposal or confirmed lesson. Previous lesson times must be proposed and confirmed again; old availability entries are not carried over. Participants choose a phone call, Google Meet, Zoom, or an in-person meeting and arrange details in chat; Loop does not create or host meetings. Dates use DD/MM/YYYY, and times are displayed in each user's local time zone. Either participant can download a confirmed lesson as a calendar event; downloaded events do not update automatically if the swap changes. Saved skills remain local to one browser. Requests from the earlier local-only demo were never sent and must be submitted again.

## Features

- First-visit tutorial, available again through **How to use Loop** in the footer
- Search and category filters
- Separate forms and cards for offered skills and wanted skills
- Country and city selection, or online-only listings
- Multiple offers and requests per account
- Saved skills
- Editable local profile
- Swap requests with recipient acceptance or decline and private chat
- Mutual swap removal: either person can request removal; the other can approve or decline
- Shared unavailable-time calendar, daily/weekly profile availability, and confirmed lesson scheduling
- Light and dark themes
- Responsive mobile navigation

## Note

Firestore must be created and the rules published before shared listings can work. A Firebase sign-in alone does not set up Firestore.

After both participants agree to removal, Loop deletes the swap, messages, and shared calendar data permanently. Cleanup runs in the browser, not on a server. Keep Loop open until the swap disappears; if cleanup is interrupted, either participant can open Chat and select **Finish removal** to retry. Profile-wide repeating unavailable times are not deleted. Firestore rules require mutual approval but do not independently guarantee that every subcollection is empty before the swap is removed.

Location choices are adapted from [GeoNames](https://www.geonames.org/) data downloaded 16 December 2026, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The list uses cities500 worldwide and populated places in Israel; duplicate names and historical or abandoned places were removed. The data may be incomplete.
