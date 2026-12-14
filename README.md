# AUREA-Advanced-Unified-Records-and-Elderly-Assistance

Backend (PowerShell):
py -m venv venv
.\venv\Scripts\Activate.ps1
```powershell
cd backend
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

See [backend setup](backend/README.md) for environment and team setup details.

Frontend:

```powershell
cd frontend
npm start
```

## Deploy the frontend to Vercel

1. Push the repository to GitHub and import it in Vercel.
2. Set the Vercel project's **Root Directory** to `frontend`.
3. Use the build settings in `frontend/vercel.json` (`npm ci`, `npm run build:web`, output directory `dist`).
4. In Vercel project settings, add the production environment variable:
   - Name: `EXPO_PUBLIC_API_URL`
   - Value: `https://aurea-advanced-unified-records-and.onrender.com`
5. Redeploy after adding or changing the environment variable.

The API URL is included in the public frontend build; do not put backend secrets in Vercel. Keep private credentials in Render's environment settings.

## Offline web app

The frontend web build is installable as a PWA. After the first successful visit while online, its app shell and versioned static assets are cached so the interface can reopen without a connection. On supported browsers, use **Install app** (or **Add to Home Screen**) from the browser menu.

Offline mode does not include backend data or actions: signing in, refreshing records, submitting forms, AI chat, and other API-backed features still need the backend and internet connection. Deploy the generated `frontend/dist` directory on HTTPS for service worker support. The service worker is revalidated on each visit so deployed updates can take effect.

## Offline native app

Expo Go needs the development server, so it is not a way to test the app without internet. Build an Android APK using the existing `preview` profile, install it while online, and then reopen it with the network disabled:

```powershell
cd frontend
npx eas-cli build --platform android --profile preview
```

This creates a standalone APK with the app code and bundled assets on the device. Sign in once while online; settings and an unexpired signed-in profile are saved locally. You can reopen the app and sign out offline; server-side logout cleanup retries when the app is active with a connection. Data refreshes, login, submissions, and other server-backed features still need a connection. The repository's `preview` build uses the production API URL, so those features work again when the device reconnects.
