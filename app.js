// SealedRate frontend: local model plus live BSC testnet flow.
// Budget and bid values are encrypted in the browser with the Zama SDK
// before any transaction is sent. Settlement pays the revealed winning
// rate through an ERC-7984 confidential token transfer, so the payment
// amount and balances stay encrypted onchain.

export const SEALED_RATE_ADDRESS = '0xbd076E72E02D6f4F7011E0b1FA51202f2443a39B';
export const CUSDCMOCK_ADDRESS = '0xbD875FBC6048461f703691793049Da082CeF9e78';
export const BSC_TESTNET_CHAIN_ID = 97;
const BSC_TESTNET_RPC = 'https://data-seed-prebsc-2-s1.binance.org:8545';

const SEALED_RATE_ABI = [
  { type: 'function', name: 'createJob', stateMutability: 'nonpayable', inputs: [
    { name: 'metadataHash', type: 'bytes32' }, { name: 'deadline', type: 'uint64' },
    { name: 'budgetInput', type: 'bytes32' }, { name: 'inputProof', type: 'bytes' }],
    outputs: [{ name: 'jobId', type: 'uint256' }] },
  { type: 'function', name: 'submitBid', stateMutability: 'nonpayable', inputs: [
    { name: 'jobId', type: 'uint256' }, { name: 'encryptedRate', type: 'bytes32' },
    { name: 'inputProof', type: 'bytes' }],
    outputs: [{ name: 'bidIndex', type: 'uint32' }] },
  { type: 'function', name: 'closeJob', stateMutability: 'nonpayable',
    inputs: [{ name: 'jobId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'nextJobId', stateMutability: 'view', inputs: [],
    outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'getJob', stateMutability: 'view',
    inputs: [{ name: 'jobId', type: 'uint256' }],
    outputs: [{ name: 'employer', type: 'address' }, { name: 'metadataHash', type: 'bytes32' },
      { name: 'deadline', type: 'uint64' }, { name: 'bidCount', type: 'uint32' },
      { name: 'closed', type: 'bool' }] },
  { type: 'function', name: 'settlementHandles', stateMutability: 'view',
    inputs: [{ name: 'jobId', type: 'uint256' }],
    outputs: [{ name: 'bestRate', type: 'bytes32' }, { name: 'winnerIndexPlusOne', type: 'bytes32' },
      { name: 'hasWinner', type: 'bytes32' }] },
  { type: 'function', name: 'bidderAt', stateMutability: 'view',
    inputs: [{ name: 'jobId', type: 'uint256' }, { name: 'bidIndex', type: 'uint32' }],
    outputs: [{ name: '', type: 'address' }] },
];

const $ = (id) => document.querySelector(id);

function setStatus(title, detail) {
  const status = $('#live-status');
  const detailEl = $('#live-detail');
  if (status) status.textContent = title;
  if (detailEl && detail !== undefined) detailEl.textContent = detail;
}

function fail(error) {
  setStatus('Something failed', error?.shortMessage || error?.message || String(error));
  console.error(error);
}

// ---------- Local auction model (no wallet needed) ----------
const result = $('#result');
$('#run')?.addEventListener('click', () => {
  const budget = Number($('#budget').value);
  const bids = $('#bids').value.split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value) && value > 0);
  let winner = -1;
  let best = Infinity;
  bids.forEach((bid, index) => {
    if (bid <= budget && bid < best) { best = bid; winner = index; }
  });
  result.innerHTML = winner < 0
    ? '<span>Settlement result</span><strong>No eligible bid</strong><p>The budget and every asking rate remain sealed.</p>'
    : `<span>Settlement result</span><strong>Contractor ${winner + 1} wins at ${best}</strong><p>The employer budget and losing rates remain sealed.</p>`;
});

// ---------- Live BSC testnet flow ----------
let account = null;
let clients = null;
let sdk = null;
let revealed = null; // { jobId, winner, rate } after public decryption

async function loadClients() {
  if (clients) return clients;
  const viem = await import('https://esm.sh/viem@2.55.19');
  const chain = viem.defineChain({
    id: BSC_TESTNET_CHAIN_ID,
    name: 'BSC Testnet',
    nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
    rpcUrls: { default: { http: [BSC_TESTNET_RPC] } },
    blockExplorers: { default: { name: 'BscScan', url: 'https://testnet.bscscan.com' } },
    testnet: true,
  });
  clients = {
    viem,
    chain,
    publicClient: viem.createPublicClient({ chain, transport: viem.http(BSC_TESTNET_RPC) }),
    // The SDK signer reads the account from the wallet client, so bind the
    // connected account here and rebuild clients when it changes.
    walletClient: viem.createWalletClient({
      account: account || undefined, chain, transport: viem.custom(window.ethereum),
    }),
  };
  return clients;
}

async function loadSdk() {
  if (sdk) return sdk;
  const { publicClient, walletClient } = await loadClients();
  const [{ ZamaSDK, bscTestnet }, { createConfig }, { web }] = await Promise.all([
    import('https://esm.sh/@zama-fhe/sdk@3.9.2'),
    import('https://esm.sh/@zama-fhe/sdk@3.9.2/viem'),
    import('https://esm.sh/@zama-fhe/sdk@3.9.2/web'),
  ]);
  const config = createConfig({
    chains: [{ ...bscTestnet, network: BSC_TESTNET_RPC }],
    publicClient,
    walletClient,
    ethereum: window.ethereum,
    relayers: { [BSC_TESTNET_CHAIN_ID]: web() },
  });
  sdk = new ZamaSDK(config);
  return sdk;
}

async function connect() {
  if (!window.ethereum) {
    setStatus('Install a wallet', 'A browser wallet such as MetaMask is required for the live testnet flow.');
    return null;
  }
  const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
  if (accounts[0] !== account) {
    // Rebuild clients and SDK so the signer is bound to the new account.
    clients = null;
    sdk = null;
    revealed = null;
  }
  account = accounts[0];
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x61' }],
    });
  } catch (error) {
    if (error?.code !== 4902) throw error;
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: '0x61',
        chainName: 'BSC Testnet',
        nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
        rpcUrls: [BSC_TESTNET_RPC],
        blockExplorerUrls: ['https://testnet.bscscan.com'],
      }],
    });
  }
  $('#connect').textContent = `${account.slice(0, 6)}...${account.slice(-4)}`;
  setStatus('Wallet connected', `${account} on BSC testnet. Create a job, or switch accounts to bid.`);
  return account;
}

async function requireAccount() {
  return account || connect();
}

// Encrypt one euint64 value bound to the SealedRate contract and sender.
export async function encryptRate(value, userAddress) {
  const zama = await loadSdk();
  return zama.encrypt({
    values: [{ value: BigInt(value), type: 'euint64' }],
    contractAddress: SEALED_RATE_ADDRESS,
    userAddress,
  });
}

async function send(functionName, args) {
  const { publicClient, walletClient } = await loadClients();
  const hash = await walletClient.writeContract({
    account, address: SEALED_RATE_ADDRESS, abi: SEALED_RATE_ABI, functionName, args,
  });
  setStatus('Transaction sent', hash);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`);
  return { hash, receipt };
}

async function createJob() {
  if (!await requireAccount()) return;
  const { viem, publicClient } = await loadClients();
  const budget = BigInt($('#job-budget').value);
  const minutes = Number($('#job-minutes').value);
  if (budget <= 0n || !(minutes > 0)) throw new Error('Budget and deadline must be positive.');
  setStatus('Encrypting budget', 'The plaintext budget never leaves this browser.');
  const enc = await encryptRate(budget, account);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + Math.round(minutes * 60));
  const metadataHash = viem.keccak256(viem.stringToBytes($('#job-title').value || 'SealedRate job'));
  const { hash } = await send('createJob', [metadataHash, deadline, enc.encryptedValues[0], enc.inputProof]);
  const next = await publicClient.readContract({
    address: SEALED_RATE_ADDRESS, abi: SEALED_RATE_ABI, functionName: 'nextJobId',
  });
  const jobId = next - 1n;
  $('#job-id').value = jobId.toString();
  setStatus(`Job ${jobId} created`, `Encrypted budget posted. Tx ${hash}. Bids close at ${new Date(Number(deadline) * 1000).toLocaleString()}.`);
}

async function submitBid() {
  if (!await requireAccount()) return;
  const jobId = BigInt($('#job-id').value);
  const rate = BigInt($('#bid-rate').value);
  if (rate <= 0n) throw new Error('Asking rate must be positive.');
  setStatus('Encrypting asking rate', 'Only the ciphertext and input proof go onchain.');
  const enc = await encryptRate(rate, account);
  const { hash } = await send('submitBid', [jobId, enc.encryptedValues[0], enc.inputProof]);
  setStatus(`Bid submitted for job ${jobId}`, `Tx ${hash}. Your rate stays sealed, win or lose.`);
}

async function closeJob() {
  if (!await requireAccount()) return;
  const jobId = BigInt($('#job-id').value);
  const { hash } = await send('closeJob', [jobId]);
  setStatus(`Job ${jobId} closed`, `Tx ${hash}. Only the winner index and winning rate are now publicly decryptable.`);
}

async function reveal() {
  const { publicClient } = await loadClients();
  const jobId = BigInt($('#job-id').value);
  const job = await publicClient.readContract({
    address: SEALED_RATE_ADDRESS, abi: SEALED_RATE_ABI, functionName: 'getJob', args: [jobId],
  });
  if (!job[4]) {
    setStatus(`Job ${jobId} is not closed yet`, `${job[3]} bid(s) so far. Close it after the deadline, then reveal.`);
    return null;
  }
  const handles = await publicClient.readContract({
    address: SEALED_RATE_ADDRESS, abi: SEALED_RATE_ABI, functionName: 'settlementHandles', args: [jobId],
  });
  setStatus('Decrypting settlement result', 'Budget and losing bids are not part of this decryption.');
  const zama = await loadSdk();
  const { clearValues } = await zama.decryption.decryptPublicValues([...handles]);
  const rate = BigInt(clearValues[handles[0]]);
  const winnerIndexPlusOne = BigInt(clearValues[handles[1]]);
  const hasWinner = Boolean(clearValues[handles[2]]);
  if (!hasWinner || winnerIndexPlusOne === 0n) {
    revealed = null;
    setStatus(`Job ${jobId}: no eligible bid`, 'The budget and every asking rate remain sealed.');
    return null;
  }
  const winner = await publicClient.readContract({
    address: SEALED_RATE_ADDRESS, abi: SEALED_RATE_ABI, functionName: 'bidderAt',
    args: [jobId, Number(winnerIndexPlusOne - 1n)],
  });
  revealed = { jobId, winner, rate };
  setStatus(`Winner: ${winner}`, `Winning rate ${rate} base units. Pay it confidentially below, the amount stays encrypted in the token transfer.`);
  return revealed;
}

const ERC20_ABI = [
  { type: 'function', name: 'mint', stateMutability: 'nonpayable',
    inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'underlying', stateMutability: 'view', inputs: [],
    outputs: [{ name: '', type: 'address' }] },
];

// Testnet only: USDCMock has an open mint, so judges can fund settlement.
async function mintMock() {
  if (!await requireAccount()) return;
  const { publicClient, walletClient } = await loadClients();
  const tokenAddress = $('#token-address').value.trim() || CUSDCMOCK_ADDRESS;
  const amount = BigInt($('#shield-amount').value);
  const underlying = await publicClient.readContract({
    address: tokenAddress, abi: ERC20_ABI, functionName: 'underlying',
  });
  const hash = await walletClient.writeContract({
    account, address: underlying, abi: ERC20_ABI, functionName: 'mint', args: [account, amount],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  setStatus('Test USDCMock minted', `${amount} base units to ${account}. Tx ${hash}. Shield it next.`);
}

// Wrap underlying USDCMock into confidential cUSDCMock for settlement.
async function shield() {
  if (!await requireAccount()) return;
  const tokenAddress = $('#token-address').value.trim() || CUSDCMOCK_ADDRESS;
  const amount = BigInt($('#shield-amount').value);
  setStatus('Shielding into cUSDCMock', 'Approving and wrapping the underlying mock token.');
  const zama = await loadSdk();
  const { txHash } = await zama.createWrappedToken(tokenAddress).shield(amount);
  setStatus('Shielded', `Confidential balance funded. Tx ${txHash}. You can pay the winner now.`);
}

async function settle() {
  if (!await requireAccount()) return;
  const outcome = revealed && revealed.jobId === BigInt($('#job-id').value) ? revealed : await reveal();
  if (!outcome) return;
  const tokenAddress = $('#token-address').value.trim() || CUSDCMOCK_ADDRESS;
  setStatus('Paying winner confidentially', `ERC-7984 transfer of the winning rate to ${outcome.winner}.`);
  const zama = await loadSdk();
  const token = zama.createToken(tokenAddress);
  const { txHash: hash } = await token.confidentialTransfer(outcome.winner, outcome.rate);
  setStatus('Winner paid', hash
    ? `Confidential transfer tx ${hash}. Amount and balances stay encrypted onchain.`
    : 'Confidential transfer submitted. Amount and balances stay encrypted onchain.');
}

$('#connect')?.addEventListener('click', () => connect().catch(fail));
$('#create-job')?.addEventListener('click', () => createJob().catch(fail));
$('#submit-bid')?.addEventListener('click', () => submitBid().catch(fail));
$('#close-job')?.addEventListener('click', () => closeJob().catch(fail));
$('#reveal')?.addEventListener('click', () => reveal().catch(fail));
$('#settle')?.addEventListener('click', () => settle().catch(fail));
$('#mint-mock')?.addEventListener('click', () => mintMock().catch(fail));
$('#shield')?.addEventListener('click', () => shield().catch(fail));
