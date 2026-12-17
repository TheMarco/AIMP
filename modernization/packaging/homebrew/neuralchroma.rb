cask "neuralchroma" do
  version "1.1.0"
  sha256 "df69e35ba8f97c9692160b9a8b9b75d83577c6ee35888cb037cf5a052339f110"

  url "https://github.com/TheMarco/NeuralChroma/releases/download/v#{version}/NeuralChroma-#{version}-macos-arm64.dmg"
  name "NeuralChroma"
  desc "The AI-Age Image Studio — AI-first, agent-native, zero-GTK fork of GNU GIMP"
  homepage "https://themarco.github.io/NeuralChroma/"

  depends_on macos: ">= :ventura"
  depends_on arch: :arm64

  app "NeuralChroma.app"

  zap trash: [
    "~/Library/Application Support/org.neuralchroma.studio",
    "~/Library/Caches/org.neuralchroma.studio",
    "~/Library/Preferences/org.neuralchroma.studio.plist",
  ]
end
