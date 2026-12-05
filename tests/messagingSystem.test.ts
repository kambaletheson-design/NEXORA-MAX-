import assert from 'node:assert/strict';
import {
  buildDirectConversationId,
  buildGroupInviteId,
  buildGroupMembershipId,
  buildMessagingBlockId,
  buildMessagingFcmNotification,
  buildNexoraConnectUrl,
  computeMessagingOutboxBackoffMs,
  computeMessagingUnreadSummary,
  filterDirectoryProfilesForSearch,
  formatMessagePreviewText,
  isBlockPairActive,
  isMessagingOutboxItemDueForSync,
  isUserEffectivelyOnline,
  mergeChatMessagesWithPending,
  overlayOutboxOnDirectConversations,
  overlayOutboxOnGroupMemberships,
  parseShipmentRefFromSearchParams,
  resolveMessageDeliveryStatus,
  resolveNexoraConnectBackRoute,
  resolveShipmentChatPeer,
  validateChatAttachmentFile,
} from '../shared/messagingEngine.js';
import {
  __setOfflineDbDriverForTest,
  clearOfflineSessionCacheOnSignOut,
  createMemoryOfflineDriver,
  enqueueMessagingOutboxItem,
  getMessagingOutboxItem,
  getOfflineMediaBlob,
  listMessagingOutboxForThread,
  listMessagingOutboxForUser,
  markAllRetryableOutboxPending,
  removeMessagingOutboxItem,
  resetStaleSyncingMessagingOutbox,
  retryMessagingOutboxItem,
  storeOfflineMediaBlob,
  type MessagingOutboxItem,
} from '../src/lib/offlineDb.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';

function flattenKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

async function runMessagingSystemTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. Deterministic 1:1 conversation, block, membership, and invite IDs are symmetrical and consistent', () => {
    assert.equal(buildDirectConversationId('uid_b', 'uid_a'), 'uid_a__uid_b');
    assert.equal(buildDirectConversationId('uid_a', 'uid_b'), 'uid_a__uid_b');
    assert.throws(() => buildDirectConversationId('same_uid', 'same_uid'));

    assert.equal(buildMessagingBlockId('blocker_1', 'blocked_2'), 'blocker_1_blocked_2');
    assert.throws(() => buildMessagingBlockId('same', 'same'));

    assert.equal(buildGroupMembershipId('grp_1', 'uid_1'), 'grp_1_uid_1');
    assert.equal(buildGroupInviteId('grp_1', 'uid_2'), 'grp_1_uid_2');
  });

  await test('2. Mutual block detection & directory search filtering hide blocked and current users', () => {
    const blocks = [{ blockerUid: 'me', blockedUid: 'bad_user' }];
    assert.deepEqual(isBlockPairActive(blocks, 'me', 'bad_user'), {
      blockedByMe: true,
      blockedMe: false,
      anyBlocked: true,
    });
    assert.deepEqual(isBlockPairActive(blocks, 'bad_user', 'me'), {
      blockedByMe: false,
      blockedMe: true,
      anyBlocked: true,
    });
    assert.deepEqual(isBlockPairActive(blocks, 'me', 'friend'), {
      blockedByMe: false,
      blockedMe: false,
      anyBlocked: false,
    });

    const directory = [
      { uid: 'me', displayName: 'Amina Me', businessName: 'Amina Foods', role: 'business_owner' },
      { uid: 'bad_user', displayName: 'Blocked Person', businessName: 'Spam Co', role: 'buyer' },
      { uid: 'u2', displayName: 'Juma Bakari', businessName: 'Kilimanjaro Maize', role: 'supplier' },
      { uid: 'u3', displayName: 'Neema Transport', businessName: 'Arusha Cargo', role: 'driver' },
    ];

    const allEligible = filterDirectoryProfilesForSearch(directory, {
      currentUid: 'me',
      queryText: '',
      blocks,
    });
    assert.deepEqual(
      allEligible.map((p) => p.uid),
      ['u2', 'u3'],
    );

    const searchMaize = filterDirectoryProfilesForSearch(directory, {
      currentUid: 'me',
      queryText: 'maize',
      blocks,
    });
    assert.deepEqual(
      searchMaize.map((p) => p.uid),
      ['u2'],
    );
  });

  await test('3. Online presence window rejects stale timestamps older than 5 minutes', () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const freshIso = new Date(now - 2 * 60 * 1000).toISOString();
    const staleIso = new Date(now - 7 * 60 * 1000).toISOString();

    assert.equal(isUserEffectivelyOnline(true, freshIso, now), true);
    assert.equal(isUserEffectivelyOnline(true, staleIso, now), false);
    assert.equal(isUserEffectivelyOnline(false, freshIso, now), false);
    assert.equal(isUserEffectivelyOnline(true, undefined, now), false);
  });

  await test('4. Delivery & read receipt progression resolves sending -> sent -> delivered -> read', () => {
    assert.equal(resolveMessageDeliveryStatus({ pendingOffline: true, status: 'sent' }), 'sending');
    assert.equal(resolveMessageDeliveryStatus({ status: 'sent' }), 'sent');
    assert.equal(resolveMessageDeliveryStatus({ status: 'delivered' }), 'delivered');
    assert.equal(resolveMessageDeliveryStatus({ status: 'sent', deliveredToUids: ['peer1'] }, 'peer1'), 'delivered');
    assert.equal(resolveMessageDeliveryStatus({ status: 'read' }), 'read');
    assert.equal(resolveMessageDeliveryStatus({ status: 'delivered', readByUids: ['peer1'] }, 'peer1'), 'read');
  });

  await test('5. Chat attachment validation allows valid media and blocks oversized/forbidden files', () => {
    assert.equal(
      validateChatAttachmentFile({ size: 500_000, type: 'image/webp', name: 'receipt.webp' }, 'image').valid,
      true,
    );
    assert.equal(
      validateChatAttachmentFile({ size: 9 * 1024 * 1024, type: 'image/jpeg', name: 'big.jpg' }, 'image').code,
      'size_exceeded',
    );
    assert.equal(
      validateChatAttachmentFile({ size: 120_000, type: 'application/pdf', name: 'invoice.pdf' }, 'document').valid,
      true,
    );
    assert.equal(
      validateChatAttachmentFile({ size: 50_000, type: 'text/csv', name: 'ledger.csv' }, 'document').valid,
      true,
    );
    assert.equal(
      validateChatAttachmentFile({ size: 20_000, type: 'image/svg+xml', name: 'vector.svg' }, 'image').code,
      'forbidden_extension',
    );
    assert.equal(
      validateChatAttachmentFile({ size: 20_000, type: 'application/x-msdownload', name: 'run.exe' }, 'document').code,
      'forbidden_extension',
    );
    assert.equal(
      validateChatAttachmentFile({ size: 150_000, type: 'audio/webm', name: 'note.webm' }, 'voice', {
        durationSec: 45,
      }).valid,
      true,
    );
    assert.equal(
      validateChatAttachmentFile({ size: 150_000, type: 'audio/webm', name: 'long.webm' }, 'voice', {
        durationSec: 360,
      }).code,
      'duration_exceeded',
    );
  });

  await test('6. Offline outbox deduplicates seamlessly via clientMessageId once confirmed by server', () => {
    const merged = mergeChatMessagesWithPending(
      [
        { id: 'msg_1', clientMessageId: 'msg_1', createdAtIso: '2026-06-01T10:00:00.000Z' },
        { id: 'srv_doc_2', clientMessageId: 'client_2', createdAtIso: '2026-06-01T10:02:00.000Z' },
      ],
      [
        { id: 'client_2', clientMessageId: 'client_2', createdAtIso: '2026-06-01T10:02:00.000Z', pendingOffline: true },
        { id: 'client_3', clientMessageId: 'client_3', createdAtIso: '2026-06-01T10:03:00.000Z', pendingOffline: true },
      ],
    );

    assert.equal(merged.length, 3);
    assert.deepEqual(
      merged.map((m) => ({ id: m.id, pending: Boolean(m.pendingOffline) })),
      [
        { id: 'msg_1', pending: false },
        { id: 'srv_doc_2', pending: false },
        { id: 'client_3', pending: true },
      ],
    );
  });

  await test('7. Unread summary aggregates DM unreads, group unreads, and pending invites while excluding blocked peers', () => {
    const summary = computeMessagingUnreadSummary({
      currentUid: 'me',
      directConversations: [
        { participantUids: ['me', 'friend1'], unreadByUid: { me: 3, friend1: 0 } },
        { participantUids: ['me', 'blocked_peer'], unreadByUid: { me: 9 } },
      ],
      groupMemberships: [
        { groupId: 'g1', uid: 'me', unreadCount: 4 },
        { groupId: 'g2', uid: 'other_user', unreadCount: 12 },
      ],
      groupInvites: [
        { inviteeUid: 'me', status: 'pending' },
        { inviteeUid: 'me', status: 'accepted' },
      ],
      blocks: [{ blockerUid: 'me', blockedUid: 'blocked_peer' }],
    });

    assert.deepEqual(summary, {
      unreadDirectCount: 3,
      unreadGroupCount: 4,
      pendingInvitesCount: 1,
      totalUnread: 8,
    });
  });

  await test('8. Localized FCM payloads and message previews support SW, EN, and FR cleanly', () => {
    const dmPayload = buildMessagingFcmNotification({
      eventType: 'direct_message',
      senderName: 'Halima',
      conversationOrGroupId: 'conv_12',
      messageId: 'm1',
      messageType: 'voice',
      language: 'sw',
    });
    assert.equal(dmPayload.route, '/messages?chat=conv_12');
    assert.ok(dmPayload.body.includes('Ujumbe wa sauti'));

    const inviteEn = buildMessagingFcmNotification({
      eventType: 'group_invite',
      senderName: 'Daniel',
      conversationOrGroupId: 'grp_5',
      messageId: 'inv_5',
      groupName: 'Mwanza Traders',
      language: 'en',
    });
    assert.equal(inviteEn.route, '/messages?tab=invites&group=grp_5');
    assert.ok(inviteEn.body.includes('invited you to join'));

    const deletedFr = formatMessagePreviewText({ messageType: 'text', isDeleted: true }, 'fr');
    assert.equal(deletedFr, 'Message supprimé');
  });

  await test('9. Recursive locale key parity matches 100% across EN, SW, and FR with zero missing keys', () => {
    const enKeys = new Set(flattenKeys(en));
    const swKeys = new Set(flattenKeys(sw));
    const frKeys = new Set(flattenKeys(fr));

    assert.deepEqual([...enKeys].filter((k) => !swKeys.has(k)), []);
    assert.deepEqual([...swKeys].filter((k) => !enKeys.has(k)), []);
    assert.deepEqual([...enKeys].filter((k) => !frKeys.has(k)), []);
    assert.deepEqual([...frKeys].filter((k) => !enKeys.has(k)), []);
    assert.ok(en.messages.groups.createTitle.length > 0);
    assert.ok(sw.messages.groups.createTitle.length > 0);
    assert.ok(fr.messages.groups.createTitle.length > 0);
    assert.equal(en.nexoraConnect.brandTitle, 'NEXORA CONNECT');
    assert.equal(sw.nexoraConnect.brandTitle, 'NEXORA CONNECT');
    assert.equal(fr.nexoraConnect.brandTitle, 'NEXORA CONNECT');
  });

  await test('10. NEXORA CONNECT URL builder, back routing, and shipment attachment parser work across both services', () => {
    const url = buildNexoraConnectUrl({
      from: 'track',
      chat: 'driver_uid_1',
      shipment: 'nxr-2026-112233',
      shipmentId: 'ship_99',
      route: 'Dar -> Arusha',
      cargo: 'Coffee Bags',
      status: 'in_transit',
      businessId: 'biz_1',
      businessName: 'Kibo Cargo',
    });
    assert.ok(url.startsWith('/messages?'));
    const parsedQs = new URLSearchParams(url.split('?')[1]);
    assert.equal(parsedQs.get('from'), 'track');
    assert.equal(parsedQs.get('chat'), 'driver_uid_1');
    assert.equal(parsedQs.get('shipment'), 'NXR-2026-112233');

    const ref = parseShipmentRefFromSearchParams(parsedQs);
    assert.deepEqual(ref, {
      entityType: 'shipment',
      entityId: 'ship_99',
      businessId: 'biz_1',
      businessName: 'Kibo Cargo',
      title: 'NXR-2026-112233 · Coffee Bags',
      subtitle: 'Dar -> Arusha · in_transit',
    });

    assert.equal(
      resolveNexoraConnectBackRoute({ from: 'driver', hasBusinesses: false }),
      '/driver',
    );
    assert.equal(
      resolveNexoraConnectBackRoute({ from: 'logistics', hasBusinesses: true }),
      '/logistics',
    );
    assert.equal(
      resolveNexoraConnectBackRoute({
        from: 'track',
        trackingCode: 'nxr-2026-112233',
        hasBusinesses: false,
      }),
      '/track/NXR-2026-112233',
    );
    assert.equal(
      resolveNexoraConnectBackRoute({ from: 'hub', hasBusinesses: true }),
      '/hub',
    );
    assert.equal(
      resolveNexoraConnectBackRoute({ from: 'biashara', hasBusinesses: true }),
      '/dashboard',
    );
  });

  await test('11. resolveShipmentChatPeer connects cargo owners and transporters without self-chatting', () => {
    assert.equal(
      resolveShipmentChatPeer({
        currentUid: 'owner_1',
        ownerId: 'owner_1',
        createdBy: 'owner_1',
        assignedDriverUid: 'driver_1',
      }),
      'driver_1',
    );
    assert.equal(
      resolveShipmentChatPeer({
        currentUid: 'driver_1',
        ownerId: 'owner_1',
        createdBy: 'creator_1',
        assignedDriverUid: 'driver_1',
      }),
      'owner_1',
    );
    assert.equal(
      resolveShipmentChatPeer({
        currentUid: 'owner_1',
        ownerId: 'owner_1',
        createdBy: 'owner_1',
      }),
      null,
    );
  });

  await test('12. IndexedDB messaging outbox caches text + media, deduplicates clientMessageId, and enforces UID isolation', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    const mediaBlob = new Blob([new Uint8Array(512)], { type: 'image/webp' });
    await storeOfflineMediaBlob({
      id: 'chatblob_1',
      scopeKey: 'uid_a::__messaging__',
      uid: 'uid_a',
      businessId: '__messaging__',
      queueItemId: 'outbox_m1',
      role: 'media',
      mimeType: 'image/webp',
      fileName: 'photo.webp',
      sizeBytes: mediaBlob.size,
      blob: mediaBlob,
      createdAtMs: 1000,
    });

    const item1: MessagingOutboxItem = {
      id: 'outbox_m1',
      uid: 'uid_a',
      clientMessageId: 'm1',
      scope: 'direct',
      conversationOrGroupId: 'uid_a__uid_b',
      recipientUid: 'uid_b',
      peerProfile: { uid: 'uid_b', displayName: 'Bakari Supplier' },
      senderProfile: { uid: 'uid_a', displayName: 'Amina Foods' },
      messageType: 'image',
      text: 'Stock receipt photo',
      mediaBlobId: 'chatblob_1',
      mediaName: 'photo.webp',
      mediaMimeType: 'image/webp',
      mediaSizeBytes: mediaBlob.size,
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1000,
      createdAtIso: '2026-06-01T10:00:00.000Z',
    };

    const firstPut = await enqueueMessagingOutboxItem(item1);
    assert.deepEqual(firstPut, { queued: true, deduplicated: false });

    const duplicatePut = await enqueueMessagingOutboxItem({
      ...item1,
      id: 'outbox_m1_dup_alias',
    });
    assert.deepEqual(duplicatePut, { queued: true, deduplicated: true });

    const itemB: MessagingOutboxItem = {
      ...item1,
      id: 'outbox_other_user',
      uid: 'uid_b',
      clientMessageId: 'm1',
      conversationOrGroupId: 'uid_b__uid_c',
      senderProfile: { uid: 'uid_b', displayName: 'Bakari Supplier' },
      recipientUid: 'uid_c',
      createdAtMs: 2000,
      createdAtIso: '2026-06-01T10:01:00.000Z',
    };
    await enqueueMessagingOutboxItem(itemB);

    const userAItems = await listMessagingOutboxForUser('uid_a');
    assert.equal(userAItems.length, 1);
    assert.equal(userAItems[0]?.id, 'outbox_m1');

    const threadItems = await listMessagingOutboxForThread('uid_a', 'uid_a__uid_b');
    assert.equal(threadItems.length, 1);

    // Sign-out with includePendingQueues: false keeps outgoing messages intact, then explicit remove cleans blob too
    await clearOfflineSessionCacheOnSignOut('uid_a', { includePendingQueues: false });
    assert.equal((await listMessagingOutboxForUser('uid_a')).length, 1);

    await removeMessagingOutboxItem('outbox_m1');
    assert.equal(await getMessagingOutboxItem('outbox_m1'), null);
    assert.equal(await getOfflineMediaBlob('chatblob_1', 'uid_a', '__messaging__'), null);
    assert.equal((await listMessagingOutboxForUser('uid_b')).length, 1);
  });

  await test('13. Stale syncing recovery, retryAll/retrySingle, and permanentFailure flags behave safely', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    const syncingItem: MessagingOutboxItem = {
      id: 'outbox_syncing',
      uid: 'uid_a',
      clientMessageId: 'syncing_1',
      scope: 'direct',
      conversationOrGroupId: 'uid_a__uid_b',
      recipientUid: 'uid_b',
      senderProfile: { uid: 'uid_a', displayName: 'Amina' },
      messageType: 'text',
      text: 'Interrupted mid-send',
      status: 'syncing',
      attemptCount: 1,
      createdAtMs: 1000,
      createdAtIso: '2026-06-01T10:00:00.000Z',
    };
    const retryableFailedItem: MessagingOutboxItem = {
      ...syncingItem,
      id: 'outbox_failed_retryable',
      clientMessageId: 'failed_1',
      status: 'failed',
      attemptCount: 3,
      nextRetryAtMs: 9999999999999,
      lastError: 'Network timeout',
      createdAtMs: 2000,
    };
    const permFailedItem: MessagingOutboxItem = {
      ...syncingItem,
      id: 'outbox_failed_perm',
      clientMessageId: 'perm_1',
      status: 'failed',
      permanentFailure: true,
      lastError: 'Insufficient permissions',
      createdAtMs: 3000,
    };

    await enqueueMessagingOutboxItem(syncingItem);
    await enqueueMessagingOutboxItem(retryableFailedItem);
    await enqueueMessagingOutboxItem(permFailedItem);

    assert.equal(await resetStaleSyncingMessagingOutbox('uid_a'), 1);
    assert.equal((await getMessagingOutboxItem('outbox_syncing'))?.status, 'pending');

    // Reconnect recovery resets retryable failed items, leaving permanentFailure untouched
    assert.equal(await markAllRetryableOutboxPending('uid_a'), 1);
    assert.equal((await getMessagingOutboxItem('outbox_failed_retryable'))?.status, 'pending');
    assert.equal((await getMessagingOutboxItem('outbox_failed_perm'))?.status, 'failed');

    // Wrong UID cannot reset item
    assert.equal(await retryMessagingOutboxItem('outbox_failed_perm', 'uid_wrong'), false);
    // Owner explicit Retry resets even permanentFailure & attemptCount
    assert.equal(await retryMessagingOutboxItem('outbox_failed_perm', 'uid_a'), true);
    const recovered = await getMessagingOutboxItem('outbox_failed_perm');
    assert.equal(recovered?.status, 'pending');
    assert.equal(recovered?.attemptCount, 0);
    assert.equal(recovered?.permanentFailure, false);
  });

  await test('14. Exponential backoff & due-for-sync evaluation throttle failed retries until backoff elapses', () => {
    assert.equal(computeMessagingOutboxBackoffMs(0, 0), 2000);
    assert.equal(computeMessagingOutboxBackoffMs(2, 0), 8000);
    assert.equal(computeMessagingOutboxBackoffMs(10, 0), 60000);

    const nowMs = 1_000_000;
    assert.equal(
      isMessagingOutboxItemDueForSync(
        { status: 'pending', attemptCount: 0, nextRetryAtMs: nowMs + 5000 },
        { nowMs, force: false },
      ),
      true,
    );
    assert.equal(
      isMessagingOutboxItemDueForSync(
        { status: 'failed', attemptCount: 2, nextRetryAtMs: nowMs + 5000 },
        { nowMs, force: false },
      ),
      false,
    );
    assert.equal(
      isMessagingOutboxItemDueForSync(
        { status: 'failed', attemptCount: 2, nextRetryAtMs: nowMs - 100 },
        { nowMs, force: false },
      ),
      true,
    );
    assert.equal(
      isMessagingOutboxItemDueForSync(
        { status: 'failed', attemptCount: 99, permanentFailure: true },
        { nowMs, force: true },
      ),
      false,
    );
  });

  await test('15. Outbox overlays update existing chats/groups and surface brand-new offline conversations', () => {
    const convOverlay = overlayOutboxOnDirectConversations({
      currentUid: 'me',
      language: 'en',
      conversations: [
        {
          id: 'me__peer1',
          participantUids: ['me', 'peer1'],
          participantProfiles: {
            me: { uid: 'me', displayName: 'Amina' },
            peer1: { uid: 'peer1', displayName: 'Juma' },
          },
          lastMessage: 'Old server message',
          lastMessageType: 'text',
          lastSenderUid: 'peer1',
          lastMessageAtIso: '2026-06-01T08:00:00.000Z',
          unreadByUid: { me: 1, peer1: 0 },
        },
      ],
      outboxItems: [
        {
          id: 'o1',
          uid: 'me',
          scope: 'direct',
          conversationOrGroupId: 'me__peer1',
          recipientUid: 'peer1',
          senderProfile: { uid: 'me', displayName: 'Amina' },
          messageType: 'text',
          text: 'Queued reply offline',
          status: 'pending',
          createdAtMs: 1000,
          createdAtIso: '2026-06-01T09:00:00.000Z',
        },
        {
          id: 'o2',
          uid: 'me',
          scope: 'direct',
          conversationOrGroupId: 'me__peer_new',
          recipientUid: 'peer_new',
          peerProfile: { uid: 'peer_new', displayName: 'Halima Cargo' },
          senderProfile: { uid: 'me', displayName: 'Amina' },
          messageType: 'voice',
          text: '',
          status: 'failed',
          createdAtMs: 2000,
          createdAtIso: '2026-06-01T10:00:00.000Z',
        },
      ],
    });

    assert.equal(convOverlay.length, 2);
    assert.equal(convOverlay[0]?.id, 'me__peer_new');
    assert.equal(convOverlay[0]?.pendingOutboxCount, 1);
    assert.equal(convOverlay[0]?.hasFailedOutbox, true);
    assert.equal(convOverlay[1]?.lastMessage, 'Queued reply offline');
    assert.equal(convOverlay[1]?.pendingOutboxCount, 1);
    assert.equal(convOverlay[1]?.hasFailedOutbox, false);

    const groupOverlay = overlayOutboxOnGroupMemberships({
      currentUid: 'me',
      language: 'en',
      groups: [
        {
          id: 'g1_me',
          groupId: 'g1',
          uid: 'me',
          role: 'member',
          groupName: 'Mwanza Suppliers',
          unreadCount: 0,
          joinedAtIso: '2026-05-01T00:00:00.000Z',
          lastMessage: 'Welcome',
          lastMessageType: 'text',
          lastMessageAtIso: '2026-06-01T07:00:00.000Z',
        },
      ],
      outboxItems: [
        {
          id: 'og1',
          uid: 'me',
          scope: 'group',
          conversationOrGroupId: 'g1',
          senderProfile: { uid: 'me', displayName: 'Amina' },
          messageType: 'document',
          text: '',
          mediaName: 'manifest.pdf',
          status: 'pending',
          createdAtMs: 3000,
          createdAtIso: '2026-06-01T11:00:00.000Z',
        },
      ],
    });

    assert.equal(groupOverlay[0]?.pendingOutboxCount, 1);
    assert.ok(groupOverlay[0]?.lastMessage?.includes('manifest.pdf'));
  });

  console.log(`\nALL MESSAGING SYSTEM TESTS PASSED (${passed}/${passed})`);
}

runMessagingSystemTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
