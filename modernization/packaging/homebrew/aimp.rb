cask "aimp" do
  version "1.0.0"
  sha256 :no_check

  url "https://github.com/TheMarco/AIMP/releases/download/v#{version}/AIMP-#{version}-macos-arm64.dmg"
  name "AIMP"
  desc "AI Image Manipulation Program — AI-first, agent-native, zero-GTK fork of GNU GIMP"
  homepage "https://github.com/TheMarco/AIMP"

  depends_on macos: ">= :ventura"
  depends_on arch: :arm64

  app "AIMP.app"

  zap trash: [
    "~/Library/Application Support/org.aimp.studio",
    "~/Library/Caches/org.aimp.studio",
    "~/Library/Preferences/org.aimp.studio.plist",
  ]
end
