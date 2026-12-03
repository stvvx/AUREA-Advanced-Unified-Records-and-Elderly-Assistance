require("dotenv").config({ path: require("node:path").resolve(__dirname, "../.env") });
require("@nomiclabs/hardhat-ethers");

const privateKey = process.env.POLYGON_SIGNER_PRIVATE_KEY;
const rpcUrl = process.env.POLYGON_RPC_URL;
const validPrivateKey = /^0x[0-9a-fA-F]{64}$/.test(privateKey || "")
  ? privateKey
  : undefined;

module.exports = {
  solidity: "0.8.24",
  paths: {
    root: require("node:path").resolve(__dirname, ".."),
    sources: "contracts",
    tests: require("node:path").resolve(__dirname, "test"),
    cache: require("node:path").resolve(__dirname, "cache"),
    artifacts: require("node:path").resolve(__dirname, "artifacts"),
  },
  networks: {
    amoy: {
      url: rpcUrl || "https://rpc-amoy.polygon.technology",
      chainId: 80002,
      accounts: validPrivateKey ? [validPrivateKey] : [],
    },
  },
};
