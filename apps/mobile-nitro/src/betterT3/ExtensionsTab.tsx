import { msg } from "gt-i18n";
import { createStackNavigator } from "nitro-ui-navigation";

import { ExtensionsScreen } from "../features/extensions/ExtensionsScreen.tsx";
import { useMessages } from "../i18n/messages.ts";

const ExtensionsStack = createStackNavigator<{ Extensions: undefined }>();

export function BetterT3ExtensionsTab() {
  const m = useMessages();
  return (
    <ExtensionsStack.Navigator initialRouteName="Extensions">
      <ExtensionsStack.Screen
        name="Extensions"
        component={ExtensionsScreen}
        options={{ title: m(msg("Extensions")) }}
      />
    </ExtensionsStack.Navigator>
  );
}
