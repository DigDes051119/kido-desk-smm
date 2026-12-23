import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "kg.kidodesk.smmstudio",
  appName: "Kido Desk SMM Studio",
  webDir: "../dist",
  server: {
    url: "https://kido-desk-smm.vercel.app",
    cleartext: true,
    androidScheme: "https",
  },
  android: {
    allowMixedContent: true,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: "ic_stat_icon",
      iconColor: "#111318",
    },
  },
};

export default config;
