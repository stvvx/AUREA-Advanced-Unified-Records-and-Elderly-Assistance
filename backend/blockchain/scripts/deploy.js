const hre = require("hardhat");

async function main() {
  const network = await hre.ethers.provider.getNetwork();
  if (Number(network.chainId) !== 80002) {
    throw new Error("Refusing deployment: this script only permits Polygon Amoy (chain ID 80002).");
  }

  const [signer] = await hre.ethers.getSigners();
  if (!signer) {
    throw new Error("No deployment signer configured. Set POLYGON_SIGNER_PRIVATE_KEY in backend/.env.");
  }

  console.log(`Deploying AureaServiceRegistry to Polygon Amoy from ${await signer.getAddress()}...`);
  const factory = await hre.ethers.getContractFactory("AureaServiceRegistry", signer);
  const registry = await factory.deploy();
  const receipt = await registry.deployTransaction.wait();
  const address = registry.address;

  console.log(`Contract address: ${address}`);
  console.log(`Deployment transaction: ${receipt.transactionHash}`);
  console.log(`Owner: ${await registry.owner()}`);
  console.log("Add this to backend/.env, then restart the backend:");
  console.log(`POLYGON_REGISTRY_CONTRACT_ADDRESS=${address}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
