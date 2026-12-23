import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "kg.kidodesk.smmstudio",
  appName: "Kido Desk SMM Studio",
  webDir: "../dist",
  server: {
    cleartext: true,
    androidScheme: "https",
  },
  android: {
    allowMixedContent: true,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: "ic_stat_icon",
      iconColor: "#0061A4",
    },
  },
};

export default config;
