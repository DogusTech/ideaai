<p align="center">
  <h1 align="center">Turaen</h1>
  <p align="center"><strong>Local-First Autonomous AI Coding Workspace for Windows</strong></p>
  <p align="center">
    An autonomous engineering workspace designed to inspect repositories, generate and refactor production code, and execute native terminal workflows directly on your machine—combining local Ollama models with cloud APIs.
  </p>
</p>

<p align="center">
  <a href="https://turaen.com">Website</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#key-features">Key Features</a> •
  <a href="#architecture--how-it-works">Architecture</a> •
  <a href="#cli-usage">CLI Usage</a> •
  <a href="#community--contributing">Contributing</a> •
  <a href="#license">License</a>
</p>

---

## 🚀 Quick Start

Get up and running in **under 2 minutes** with your local repository:

```bash
# 1. Clone the repository
git clone [https://github.com/DogusTech/turaen.git](https://github.com/DogusTech/turaen.git)
cd turaen

# 2. Install dependencies & setup environment
pnpm install
cp .env.example .env.local

# 3. Launch the autonomous agent CLI
node bin/ideaai "Analyze my repo architecture and list optimization targets"

# Or run the desktop workspace:
pnpm run dev
