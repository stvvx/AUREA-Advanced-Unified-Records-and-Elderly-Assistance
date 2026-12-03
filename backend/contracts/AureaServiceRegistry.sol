// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Stores salted service-record digests only. Never pass personal data.
contract AureaServiceRegistry {
    address public immutable owner;
    mapping(bytes32 => bool) public isAnchored;

    event ServiceRecordAnchored(
        bytes32 indexed recordDigest,
        bytes32 indexed serviceDigest,
        address indexed anchorer,
        uint256 anchoredAt
    );

    error NotOwner();
    error AlreadyAnchored();
    error InvalidDigest();

    constructor() {
        owner = msg.sender;
    }

    function anchor(bytes32 recordDigest, bytes32 serviceDigest) external {
        if (msg.sender != owner) revert NotOwner();
        if (recordDigest == bytes32(0) || serviceDigest == bytes32(0)) revert InvalidDigest();
        if (isAnchored[recordDigest]) revert AlreadyAnchored();

        isAnchored[recordDigest] = true;
        emit ServiceRecordAnchored(recordDigest, serviceDigest, msg.sender, block.timestamp);
    }
}
