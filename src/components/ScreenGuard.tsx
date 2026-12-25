// A screen that fails to draw shows this instead of closing the app: the others, the audiobook and clipping in the
// background go on. Around every screen (screenLayout in the two navigators).

import { router } from 'expo-router';
import { Component, type ReactNode } from 'react';
import { View } from 'react-native';
import { useTheme } from '../theme';
import { errorMessage } from '../utils/format';
import { Empty } from './states';

export class ScreenGuard extends Component<{ children: ReactNode }, { error?: unknown }> {
  state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error() };
  }
  render() {
    return this.state.error ? <Failed error={this.state.error} onRetry={() => this.setState({ error: undefined })} /> : this.props.children;
  }
}

function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const c = useTheme();
  return (
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.bg }}>
      <Empty
        icon="alert-circle-outline"
        title="This screen couldn’t be shown"
        message={`Nothing in your library was changed. (${errorMessage(error).slice(0, 200)})`}
        action={{ label: 'Try again', onPress: onRetry }}
        secondary={{ label: 'Go back', onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      />
    </View>
  );
}

export const guarded = ({ children }: { children: ReactNode }) => <ScreenGuard>{children}</ScreenGuard>;
