import assert from 'node:assert/strict';
import {
  buildDirectConversationId,
  buildGroupInviteId,
  buildGroupMembershipId,
  buildMessagingBlockId,
  buildMessagingFcmNotification,
  computeMessagingUnreadSummary,
  filterDirectoryProfilesForSearch,
  formatMessagePreviewText,
  isBlockPairActive,
  isUserEffectivelyOnline,
  mergeChatMessagesWithPending,
  resolveMessageDeliveryStatus,
  validateChatAttachmentFile,
} from '../shared/messagingEngine.js';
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
  });

  console.log(`\nALL MESSAGING SYSTEM TESTS PASSED (${passed}/${passed})`);
}

runMessagingSystemTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
