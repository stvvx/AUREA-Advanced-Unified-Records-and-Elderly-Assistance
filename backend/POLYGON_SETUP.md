# Polygon service integrity setup

The super-admin Blockchain page checks Polygon Amoy, summarizes AUREA service application counts, displays off-chain application fields, and can anchor a salted digest for one application or every existing service record. The anchoring endpoints reject mainnet transactions; this setup is testnet-only (Amoy chain ID `80002`).

## Setup

1. Apply `migrations/046_polygon_service_anchors.sql` to the AUREA Supabase database.
2. Install backend dependencies with `pip install -r requirements.txt` so Web3.py is available.
3. In a terminal, change to `backend/blockchain`, install the Hardhat dependencies, and compile the registry:

   ```powershell
   cd backend\blockchain
   npm install
   npm run compile
   ```

4. Make sure `backend/.env` contains `POLYGON_RPC_URL` and `POLYGON_SIGNER_PRIVATE_KEY`, then deploy to Amoy from that same `backend/blockchain` folder:

   ```powershell
   npx hardhat run scripts/deploy.js --network amoy
   ```

   The script is restricted to Polygon Amoy (chain ID `80002`) and prints the registry address and deployment transaction. Deploy from a dedicated testnet wallet. The contract owner will be the same wallet that signs application anchors.

5. Add the printed address to `backend/.env`, then restart the backend:

   ```dotenv
   POLYGON_NETWORK=amoy
   POLYGON_RPC_URL=<your Polygon Amoy RPC endpoint>
   POLYGON_REGISTRY_CONTRACT_ADDRESS=<deployed contract address>
   POLYGON_SIGNER_PRIVATE_KEY=<dedicated wallet private key>
   ```

6. Fund that dedicated wallet with Amoy testnet POL from a faucet. The page verifies that the configured signer owns the registry contract before enabling the **Anchor all service records on Amoy** button.

Keep the RPC key and signer private key in the backend environment only. Never place the signer private key in frontend configuration or paste it into chat.

Each record is a separate Amoy transaction and uses testnet gas. A random 32-byte salt is retained in the private database alongside the application reference; only the resulting digest and service digest are sent to the contract. Names, contact details, addresses, signatures, uploaded files, and application contents remain off-chain. The page displays each transaction link and verifies the contract's on-chain digest mapping after confirmation. Use **Anchor all** again later to catch records submitted after the previous bulk run; previously submitted or confirmed records are skipped.
