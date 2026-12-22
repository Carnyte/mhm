// The sheet for writing a comment (AO3). What's typed is kept per chapter until it's posted, so
// closing the sheet, a lost connection or a login in between never costs the text. A visitor's name
// and email address are only sent with the comment, never stored.

import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, TextInput, View } from 'react-native';
import type { NewComment } from '../sources/types';
import { useTheme } from '../theme';
import { formatFull } from '../utils/format';
import { Button, Input, T } from './ui';

const drafts = new Map<string, string>();

/** Forgets an unsent comment (it was posted). */
export function dropDraft(id: string) {
  drafts.delete(id);
}

export function CommentCompose({
  draftId,
  title,
  asGuest,
  maxLength,
  problem,
  onSend,
  onClose,
}: {
  /** What the draft belongs to ("ao3:5:2"). */
  draftId: string;
  title: string;
  asGuest: boolean;
  maxLength: number;
  /** Why the last try didn't go through (toasts sit under this sheet). */
  problem?: string;
  /** Resolves once the site has answered. */
  onSend: (c: NewComment) => Promise<void>;
  onClose: () => void;
}) {
  const c = useTheme();
  const [text, setText] = useState(() => drafts.get(draftId) ?? '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const left = maxLength - text.length;
  const ready = !!text.trim() && left >= 0 && (!asGuest || (!!name.trim() && !!email.trim()));

  const send = async () => {
    setSending(true);
    try {
      await onSend({ text, ...(asGuest ? { name, email } : {}) });
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, gap: 12 }}>
          <Button small kind="ghost" title="Close" onPress={onClose} />
          <T size={16} weight="700" numberOfLines={1} style={{ flex: 1 }} center>
            {title}
          </T>
          <Button small title="Post" onPress={send} loading={sending} disabled={!ready} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 0, gap: 12 }} keyboardShouldPersistTaps="handled">
          {!!problem && (
            <T size={14} style={{ color: c.danger, lineHeight: 20 }}>
              {problem}
            </T>
          )}
          {asGuest && (
            <View style={{ gap: 8 }}>
              <Input placeholder="Name" accessibilityLabel="Name" value={name} onChangeText={setName} maxLength={100} autoCorrect={false} />
              <Input placeholder="Email" accessibilityLabel="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              <T muted size={12}>
                You’re not logged in, so AO3 asks for a name and an email address. The address isn’t shown publicly, and FicShelf doesn’t keep it.
              </T>
            </View>
          )}
          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(t);
              if (t) drafts.set(draftId, t);
              else drafts.delete(draftId);
            }}
            placeholder="Write a comment…"
            placeholderTextColor={c.textMuted}
            accessibilityLabel="Comment"
            multiline
            autoFocus={!asGuest}
            textAlignVertical="top"
            style={{ minHeight: 200, backgroundColor: c.surface, color: c.text, borderRadius: 12, padding: 14, fontSize: 16, lineHeight: 23, borderWidth: 1, borderColor: c.border }}
          />
          <T size={12} muted={left >= 0} style={{ textAlign: 'right', ...(left < 0 ? { color: c.danger } : {}) }}>
            {left >= 0 ? `${formatFull(left)} characters left` : `${formatFull(-left)} characters too many`}
          </T>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
