// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title SealedRate
/// @notice Confidential contractor-rate auctions for payroll and freelance work.
/// @dev The employer budget and every asking rate stay encrypted. FHE compares
///      bids against the encrypted budget and keeps only the lowest eligible
///      rate. After the deadline, only the winning bid index and winning rate
///      become publicly decryptable for settlement. Losing rates and the
///      employer budget are never made public by this contract.
contract SealedRate is ZamaMultiChainConfig {
    struct Job {
        address employer;
        bytes32 metadataHash;
        uint64 deadline;
        uint32 bidCount;
        bool closed;
        euint64 budget;
        euint64 bestRate;
        euint64 winnerIndexPlusOne;
        ebool hasWinner;
    }

    uint256 public nextJobId = 1;

    mapping(uint256 jobId => Job) private _jobs;
    mapping(uint256 jobId => mapping(address bidder => bool)) public hasBid;
    mapping(uint256 jobId => mapping(address bidder => euint64)) private _ownRate;
    mapping(uint256 jobId => address[]) private _bidders;

    event JobCreated(uint256 indexed jobId, address indexed employer, bytes32 metadataHash, uint64 deadline);
    event BidSubmitted(uint256 indexed jobId, address indexed bidder, uint32 bidIndex);
    event JobClosed(uint256 indexed jobId, uint32 bidCount);

    error InvalidDeadline();
    error JobNotFound();
    error BiddingClosed();
    error EmployerCannotBid();
    error AlreadyBid();
    error DeadlineNotReached();
    error AlreadyClosed();

    /// @notice Create a job with an encrypted maximum budget.
    /// @param metadataHash Hash of the public job description stored offchain.
    /// @param deadline Unix timestamp after which bids are rejected.
    /// @param budgetInput External encrypted budget in the smallest unit
    ///        of the settlement asset chosen by the application.
    /// @param inputProof Zama input proof bound to this contract and sender.
    function createJob(
        bytes32 metadataHash,
        uint64 deadline,
        externalEuint64 budgetInput,
        bytes calldata inputProof
    ) external returns (uint256 jobId) {
        if (deadline <= block.timestamp) revert InvalidDeadline();

        jobId = nextJobId++;
        Job storage job = _jobs[jobId];
        job.employer = msg.sender;
        job.metadataHash = metadataHash;
        job.deadline = deadline;
        job.budget = FHE.fromExternal(budgetInput, inputProof);
        job.bestRate = FHE.asEuint64(type(uint64).max);
        job.winnerIndexPlusOne = FHE.asEuint64(0);
        job.hasWinner = FHE.asEbool(false);

        FHE.allowThis(job.budget);
        FHE.allow(job.budget, msg.sender);
        FHE.allowThis(job.bestRate);
        FHE.allowThis(job.winnerIndexPlusOne);
        FHE.allowThis(job.hasWinner);

        emit JobCreated(jobId, msg.sender, metadataHash, deadline);
    }

    /// @notice Submit one encrypted asking rate for a job.
    /// @dev Eligibility and ranking are computed entirely on ciphertexts.
    ///      A tie keeps the earlier bidder, which is deterministic and does
    ///      not reveal that a tie occurred.
    function submitBid(
        uint256 jobId,
        externalEuint64 encryptedRate,
        bytes calldata inputProof
    ) external returns (uint32 bidIndex) {
        Job storage job = _job(jobId);
        if (job.closed || block.timestamp >= job.deadline) revert BiddingClosed();
        if (msg.sender == job.employer) revert EmployerCannotBid();
        if (hasBid[jobId][msg.sender]) revert AlreadyBid();

        euint64 rate = FHE.fromExternal(encryptedRate, inputProof);
        bidIndex = job.bidCount;
        job.bidCount = bidIndex + 1;
        hasBid[jobId][msg.sender] = true;
        _bidders[jobId].push(msg.sender);
        _ownRate[jobId][msg.sender] = rate;

        ebool positive = FHE.gt(rate, uint64(0));
        ebool withinBudget = FHE.le(rate, job.budget);
        ebool eligible = FHE.and(positive, withinBudget);
        ebool improves = FHE.lt(rate, job.bestRate);
        ebool shouldWin = FHE.and(eligible, improves);

        job.bestRate = FHE.select(shouldWin, rate, job.bestRate);
        job.winnerIndexPlusOne = FHE.select(
            shouldWin,
            FHE.asEuint64(uint64(bidIndex) + 1),
            job.winnerIndexPlusOne
        );
        job.hasWinner = FHE.or(job.hasWinner, eligible);

        FHE.allowThis(rate);
        FHE.allow(rate, msg.sender);
        FHE.allowThis(job.bestRate);
        FHE.allowThis(job.winnerIndexPlusOne);
        FHE.allowThis(job.hasWinner);

        emit BidSubmitted(jobId, msg.sender, bidIndex);
    }

    /// @notice Close a job after its deadline and reveal only settlement data.
    /// @dev The budget and losing bids remain encrypted. The winning rate is
    ///      revealed because both parties need a common settlement amount.
    function closeJob(uint256 jobId) external {
        Job storage job = _job(jobId);
        if (job.closed) revert AlreadyClosed();
        if (block.timestamp < job.deadline) revert DeadlineNotReached();

        job.closed = true;
        job.bestRate = FHE.makePubliclyDecryptable(job.bestRate);
        job.winnerIndexPlusOne = FHE.makePubliclyDecryptable(job.winnerIndexPlusOne);
        job.hasWinner = FHE.makePubliclyDecryptable(job.hasWinner);

        emit JobClosed(jobId, job.bidCount);
    }

    function getJob(uint256 jobId)
        external
        view
        returns (
            address employer,
            bytes32 metadataHash,
            uint64 deadline,
            uint32 bidCount,
            bool closed
        )
    {
        Job storage job = _job(jobId);
        return (job.employer, job.metadataHash, job.deadline, job.bidCount, job.closed);
    }

    /// @notice Encrypted budget handle. Only the employer receives ACL access.
    function encryptedBudget(uint256 jobId) external view returns (euint64) {
        return _job(jobId).budget;
    }

    /// @notice A bidder can retrieve the handle for their own encrypted rate.
    function encryptedOwnRate(uint256 jobId, address bidder) external view returns (euint64) {
        _job(jobId);
        return _ownRate[jobId][bidder];
    }

    /// @notice Settlement handles, publicly decryptable only after close.
    function settlementHandles(uint256 jobId)
        external
        view
        returns (euint64 bestRate, euint64 winnerIndexPlusOne, ebool hasWinner)
    {
        Job storage job = _job(jobId);
        return (job.bestRate, job.winnerIndexPlusOne, job.hasWinner);
    }

    function bidderAt(uint256 jobId, uint32 bidIndex) external view returns (address) {
        _job(jobId);
        return _bidders[jobId][bidIndex];
    }

    function _job(uint256 jobId) private view returns (Job storage job) {
        job = _jobs[jobId];
        if (job.employer == address(0)) revert JobNotFound();
    }
}
