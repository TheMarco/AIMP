cask "neuralchroma" do
  version "1.2.0"
  sha256 "3a0fa4d336f8bc43d083cca41dfb525cbbaf72523c18a1451860b5ed338b06b2"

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
