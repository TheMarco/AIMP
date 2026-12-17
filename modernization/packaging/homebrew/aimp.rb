cask "aimp" do
  version "1.0.0"
  sha256 "36e9b13d51fc88737cc5bb8b63f2bfeb3e1259e9a24eddc6e76e418e6482682c"

  url "https://github.com/TheMarco/AIMP/releases/download/v#{version}/AIMP-#{version}-macos-arm64.dmg"
  name "AIMP"
  desc "AI Image Manipulation Program — AI-first, agent-native, zero-GTK fork of GNU GIMP"
  homepage "https://themarco.github.io/AIMP/"

  depends_on macos: ">= :ventura"
  depends_on arch: :arm64

  app "AIMP.app"

  zap trash: [
    "~/Library/Application Support/org.aimp.studio",
    "~/Library/Caches/org.aimp.studio",
    "~/Library/Preferences/org.aimp.studio.plist",
  ]
end
