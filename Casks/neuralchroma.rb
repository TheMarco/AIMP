cask "neuralchroma" do
  version "1.4.0"
  sha256 "726d57fe2188c69023bc498c971f06a9517ec8cbcce3c5b3efdb9b97d6ed14c6"

  url "https://github.com/TheMarco/NeuralChroma/releases/download/v#{version}/NeuralChroma-#{version}-macos-arm64.dmg"
  name "NeuralChroma"
  desc "AI-first, agent-native, zero-GTK desktop fork of GNU GIMP 3.2.8"
  homepage "https://themarco.github.io/NeuralChroma/"

  depends_on macos: :sequoia
  depends_on arch: :arm64

  app "NeuralChroma.app"
  binary "#{appdir}/NeuralChroma.app/Contents/MacOS/neuralchroma", target: "neuralchroma"

  zap trash: [
    "~/Library/Application Support/org.neuralchroma.studio",
    "~/Library/Caches/org.neuralchroma.studio",
    "~/Library/Preferences/org.neuralchroma.studio.plist",
  ]
end
