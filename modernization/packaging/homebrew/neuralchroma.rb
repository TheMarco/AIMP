cask "neuralchroma" do
  version "1.1.0"
  sha256 "eb39d636c6d0760bdebdddc62007cb410e68760ea2ff2b6f66f01ff5f6aa701e"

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
