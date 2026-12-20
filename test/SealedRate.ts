import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { keccak256, stringToBytes } from 'viem';

void describe('SealedRate', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const [employer, alice, bob, carol] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();

  async function encrypt(value: bigint, contractAddress: `0x${string}`, userAddress: `0x${string}`) {
    return fhevm.helpers.encryptUint64({ value, contractAddress, userAddress });
  }

  type SealedRateContract = Awaited<ReturnType<typeof viem.getContractAt<'SealedRate'>>>;

  async function createJob(contract: SealedRateContract, budget = 1_000n) {
    const block = await publicClient.getBlock();
    const deadline = block.timestamp + 3_600n;
    const encrypted = await encrypt(budget, contract.address, employer.account.address);
    await contract.write.createJob([
      keccak256(stringToBytes('Build a confidential payroll dashboard')),
      deadline,
      encrypted.externalEuint64,
      encrypted.inputProof,
    ]);
    return deadline;
  }

  async function bid(
    contract: SealedRateContract,
    wallet: typeof alice,
    rate: bigint,
  ) {
    const encrypted = await encrypt(rate, contract.address, wallet.account.address);
    const asBidder = await viem.getContractAt('SealedRate', contract.address, { client: { wallet } });
    await asBidder.write.submitBid([1n, encrypted.externalEuint64, encrypted.inputProof]);
  }

  void it('selects the lowest eligible encrypted rate without revealing the budget', async function () {
    const contract = await viem.deployContract('SealedRate');
    await createJob(contract, 1_000n);

    await bid(contract, alice, 900n);
    await bid(contract, bob, 750n);
    await bid(contract, carol, 1_200n);

    const job = await contract.read.getJob([1n]);
    assert.equal(job[3], 3);
    assert.equal(job[4], false);

    await testClient.increaseTime({ seconds: 3_601 });
    await testClient.mine({ blocks: 1 });
    await contract.write.closeJob([1n]);

    const [bestRate, winnerIndexPlusOne, hasWinner] = await contract.read.settlementHandles([1n]);
    const clearRate = await fhevm.helpers.decryptPublicUint64({
      euint64: bestRate
    });
    const clearWinner = await fhevm.helpers.decryptPublicUint64({
      euint64: winnerIndexPlusOne
    });
    const clearHasWinner = await fhevm.helpers.decryptPublicBool({
      ebool: hasWinner
    });

    assert.equal(clearRate, 750n);
    assert.equal(clearWinner, 2n);
    assert.equal(clearHasWinner, true);
    assert.equal((await contract.read.bidderAt([1n, 1])).toLowerCase(), bob.account.address.toLowerCase());
  });

  void it('keeps the earlier bidder on a tie', async function () {
    const contract = await viem.deployContract('SealedRate');
    await createJob(contract, 500n);
    await bid(contract, alice, 400n);
    await bid(contract, bob, 400n);

    await testClient.increaseTime({ seconds: 3_601 });
    await testClient.mine({ blocks: 1 });
    await contract.write.closeJob([1n]);

    const [, winnerIndexPlusOne] = await contract.read.settlementHandles([1n]);
    const clearWinner = await fhevm.helpers.decryptPublicUint64({
      euint64: winnerIndexPlusOne
    });
    assert.equal(clearWinner, 1n);
  });

  void it('reports no winner when every bid is above the encrypted budget', async function () {
    const contract = await viem.deployContract('SealedRate');
    await createJob(contract, 300n);
    await bid(contract, alice, 301n);

    await testClient.increaseTime({ seconds: 3_601 });
    await testClient.mine({ blocks: 1 });
    await contract.write.closeJob([1n]);

    const [, winnerIndexPlusOne, hasWinner] = await contract.read.settlementHandles([1n]);
    assert.equal(
      await fhevm.helpers.decryptPublicUint64({
        euint64: winnerIndexPlusOne
      }),
      0n,
    );
    assert.equal(
      await fhevm.helpers.decryptPublicBool({
        ebool: hasWinner
      }),
      false,
    );
  });
});
