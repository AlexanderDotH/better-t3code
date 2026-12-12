import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { lazy, Suspense, useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { agentUiExpandedBlocks, agentUiStateStore } from "./agentUiLogic";

// Loads OpenUI and its zod schemas only when a block opens full screen.
const AgentUiView = lazy(() =>
  import("./AgentUiView").then((module) => ({ default: module.AgentUiView })),
);

type Props = StaticScreenProps<{ readonly blockKey: string }>;

/** A finished chat block on a full screen; its values are the chat block's, through the shared store. */
export function AgentUiFullscreenScreen({ route }: Props) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { blockKey } = route.params;
  const [block] = useState(() => agentUiExpandedBlocks.get(blockKey) ?? null);
  const [initialState] = useState(() => agentUiStateStore.read(blockKey));
  const send = block?.send;

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={block?.title ?? gt`Interactive reply`}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Exit full screen`}
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
      >
        {block === null ? (
          <Text className="py-10 text-center text-sm text-foreground-muted">
            {gt`This UI is no longer available. Open it again from the reply.`}
          </Text>
        ) : (
          <Suspense fallback={null}>
            <AgentUiView
              document={block.document}
              streaming={false}
              initialState={initialState}
              onStateUpdate={(state) => agentUiStateStore.write(blockKey, state)}
              onContinue={
                send
                  ? (message) => {
                      void send(message).catch(() => Dialog.alert(gt`Could not send the message.`));
                      // Back to the reply, where the sent message appears.
                      navigation.goBack();
                    }
                  : undefined
              }
              continueDisabledReason={block.continueDisabledReason}
            />
          </Suspense>
        )}
      </ScrollView>
    </View>
  );
}
