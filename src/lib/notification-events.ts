/** A specific mention takes precedence over the ordinary comment notice. */
export function commentNoticeRecipients(
  participants: readonly string[],
  selectedMentions: readonly string[],
) {
  const mentions = new Set(selectedMentions);
  return {
    mentioned: [...mentions],
    commented: [...new Set(participants)].filter((id) => !mentions.has(id)),
  };
}

export function notificationDedupeKey(
  type: string,
  event: readonly (string | number)[],
  userId: string,
): string {
  return JSON.stringify([type, ...event, userId]);
}
