# SealedRate

Confidential contractor-rate auctions for payroll and freelance work on BNB Chain, powered by Zama FHE.

Employers should not have to publish their maximum budget. Contractors should not have to publish their lowest acceptable rate. SealedRate keeps both sides encrypted, computes the lowest eligible bid on ciphertexts, and reveals only the winning bid index and rate after the deadline.

Built for Zama Developer Program Season 6, the Zama track of the BNB Privacy Hackathon. Submission deadline: 15 January 2027.

## Why confidentiality is essential

A public auction destroys the negotiation it is meant to run:

- Contractors can see the employer maximum and bid just below it.
- Employers can see every contractor floor and use it in future negotiations.
- Losing bids become permanent market intelligence for competitors.

SealedRate removes that leakage. The contract never needs plaintext budget or bid values to rank the auction.

## Privacy model

| Data | Employer | Bidder | Public |
| --- | --- | --- | --- |
| Employer budget | Own value | No | No |
| Own asking rate | No | Own value | No |
| Losing rates | No | No | No |
| Winner index and winning rate | After close | After close | After close |

The winning rate is revealed only because settlement needs one shared amount. The budget and losing rates are not made publicly decryptable.

## How it works

1. The employer encrypts a maximum budget with the Zama SDK and calls `createJob`.
2. Each contractor encrypts an asking rate and calls `submitBid` once.
3. `SealedRate` uses FHE comparisons and `FHE.select` to keep the lowest positive rate that is within the encrypted budget.
4. A tie keeps the earlier bidder.
5. After the deadline, anyone can call `closeJob`. Only `bestRate`, `winnerIndexPlusOne`, and `hasWinner` become publicly decryptable.
6. The application maps the winning index to `bidderAt`, publicly decrypts only the settlement handles with `sdk.decryption.decryptPublicValues`, and pays the revealed rate to the winner through an ERC-7984 confidential token transfer (`sdk.createToken(address).confidentialTransfer(winner, rate)`), so the payment amount and balances stay encrypted onchain. Rates are denominated in settlement token base units. On BSC testnet the default settlement token is Zama's cUSDCMock, `0xbD875FBC6048461f703691793049Da082CeF9e78`.

## Repository

- `contracts/SealedRate.sol`, FHE auction contract inheriting `ZamaMultiChainConfig`.
- `test/SealedRate.ts`, local FHE tests for eligible ranking, ties, and no winner.
- `ignition/modules/SealedRate.ts`, Hardhat Ignition deployment module.
- `frontend/`, product demo with a local auction model plus the live BSC testnet flow: wallet connect and chain switch, browser encryption, create job, submit bid, close, public reveal, and confidential token settlement.

## Run locally

Requirements: Node.js 22.23.4 or later.

```bash
npm install
npm run compile
npm test
npm run demo
```

Open `http://127.0.0.1:4173`.

The frontend includes a local auction model so judges can understand the flow immediately, and a live BSC testnet panel that runs the real flow against the deployed contract. To demo it: connect a testnet wallet with tBNB, create a job with a short deadline, switch to a second account and bid, wait for the deadline, close, reveal, then pay the winner in cUSDCMock. The contract tests exercise the real encrypted ranking logic through the Zama Hardhat plugin.

## Deploy to BNB Smart Chain testnet

Chain ID: `97`.

Store credentials in the Hardhat keystore. Never commit a private key.

```bash
npx hardhat keystore set BSC_TESTNET_RPC_URL
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npm run deploy:bsc-testnet
```

Deployment address: see Live deployment below.

## Current status

- Encrypted budget and bids implemented.
- FHE eligibility, ranking, tie handling, and limited reveal implemented.
- Three local FHE tests passing.
- Deployed on BSC testnet, first encrypted `createJob` verified onchain.
- Frontend wired end to end: Zama SDK browser encryption for budget and bids, public decryption of settlement handles only, and ERC-7984 confidential token settlement to the winner, defaulting to cUSDCMock on BSC testnet. The live panel also mints test USDCMock and shields it into cUSDCMock, so judges can fund settlement without a faucet.
- Full settlement proven onchain 19 Dec 2026, job 2: encrypted budget 1000, encrypted bid 750, close after deadline, public reveal of winner and rate 750 only, USDCMock mint, shield into cUSDCMock, and confidential transfer to the winner. Reproduce with `npm run e2e:settlement` (needs a testnet wallet with tBNB, see `scripts/e2e-settlement.mjs`).
- Public demo live at https://ishol16.github.io/sealed-rate/ , pitch video at https://youtu.be/w2BaRQM-BCw , and X thread at https://x.com/xwan_wanx/status/2134581312090415273 . Submitted to the Zama track of the BNB Privacy Hackathon on HackQuest on 20 Dec 2026, project page https://www.hackquest.io/projects/SealedRate .

## Security notes

- One bid per address per job.
- Employer cannot bid on their own job.
- Bids close at the deadline.
- Reveal is impossible through the contract before the deadline.
- This is a hackathon prototype and has not been audited. Do not use it with real funds.

## License

BSD-3-Clause-Clear. Based on the official Zama FHEVM Hardhat template.

## Live deployment, BSC testnet

- Contract: `0xbd076E72E02D6f4F7011E0b1FA51202f2443a39B` (chain 97)
- Deployment tx: `0xe889b437346ef4f5e9354f9ba7605bc83486286462f7080ec6fa26ef73b80789`, block 149222712. First encrypted `createJob` tx: `0x8d72dcff95cfff897884136070f3f0970b0274d4464cd4c0eed84994345af3aa`
- Explorer: https://testnet.bscscan.com/address/0xbd076E72E02D6f4F7011E0b1FA51202f2443a39B
- End to end verified 18 Dec 2026: budget encrypted in Node with `@zama-fhe/sdk` bscTestnet preset, `createJob` succeeded at block 149223005, job 1 readable onchain with bidCount 0. Run it again with `node scripts/e2e.mjs`.
- Settlement end to end verified 19 Dec 2026, job 2: createJob `0x8a1450515bdb74eb00e669ff0ba2a955f9ff809a69da7208a29d62190efd4224`, submitBid `0x198c76f5a6f6f4996efd0864ddf815bbf40cb81cc6766637723e240c23764096`, closeJob `0x2e2bd903da30b030b6d97c885d908b5b41cf11c5eab98d700462e7144cb30354`, reveal rate 750, shield `0x7aaee46ef8da9c2799af82e51515794da87e839f371ad82205faa15cd290eb2f`, confidentialTransfer `0x00a8d22862a33ac28828bb44d41a9e3ca903d024721f0488e255f2571cd0570b`.
- Frontend encrypts in the browser through the same SDK web relayer, see `encryptRate` in `frontend/app.js`.
