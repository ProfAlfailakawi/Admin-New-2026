/**
 * «استلمت المحادثة» from the Live Activity records `claimedBy`, never `assignedTo`: the console's reply guard locks a
 * conversation to its assignee, and a tap on a Lock Screen must not lock anyone out. A claim only takes the
 * conversation off the card; it stays in the inbox's «needs support» queue until somebody answers it.
 */
export function claimRelease(patch: { mode?: string; status?: string }): { claimedBy?: ''; claimedAt?: '' } {
  // Back to the bot (also by auto-resume), closed, or asking for a person again: the claim is over.
  return patch?.mode === 'bot' || patch?.status === 'closed' || patch?.status === 'needs_support' ? { claimedBy: '', claimedAt: '' } : {};
}

/** The console's reply guard: a person's conversation assigned to someone else. Claims are not assignments. */
export function assignedToAnother(conversation: any, email: string): boolean {
  return Boolean(conversation?.mode === 'human' && conversation?.assignedTo
    && String(conversation.assignedTo).toLowerCase() !== String(email || '').toLowerCase());
}
