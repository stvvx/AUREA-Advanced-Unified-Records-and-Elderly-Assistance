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
