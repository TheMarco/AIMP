cask "neuralchroma" do
  version "1.2.1"
  sha256 "cc8fc4c216dd470f2a9e88a5c4cb5180a126ffd601c368be880a7bca1dd36a0a"

  url "https://github.com/TheMarco/NeuralChroma/releases/download/v#{version}/NeuralChroma-#{version}-macos-arm64.dmg"
  name "NeuralChroma"
  desc "The AI-Age Image Studio — AI-first, agent-native, zero-GTK fork of GNU GIMP"
  homepage "https://themarco.github.io/NeuralChroma/"

  depends_on macos: ">= :sequoia"
  depends_on arch: :arm64

  app "NeuralChroma.app"

  zap trash: [
    "~/Library/Application Support/org.neuralchroma.studio",
    "~/Library/Caches/org.neuralchroma.studio",
    "~/Library/Preferences/org.neuralchroma.studio.plist",
  ]
end
