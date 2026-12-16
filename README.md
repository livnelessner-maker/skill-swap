# Loop — Local Skill Swap

A local-first skill exchange app. Discover skills, save people, sign in with Firebase, and propose swaps. Profile details and demo swap data stay in the browser's `localStorage`.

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

## Features

- First-visit tutorial, available again through **How to use Loop** in the footer
- Search and category filters
- Separate forms and cards for offered skills and wanted skills
- Multiple offers and requests per account
- Saved skills
- Editable local profile
- Swap request creation and confirmation
- Light and dark themes
- Responsive mobile navigation

## Note

Listings and swap requests are stored on the current device, not shared with other users. Swap requests are not sent to real people.
