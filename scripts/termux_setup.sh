#!/data/data/com.termux/files/usr/bin/bash

# Exit on error and print commands
set -e
set -x

# Update and install required repo
pkg update -y && pkg upgrade -y
pkg install -y x11-repo

# Install the server runtime and POV video encoder
pkg install -y openjdk-25 ffmpeg

# Create soulfire dir and set as pwd
mkdir -p ~/soulfire
cd ~/soulfire

# Prepare jars
mkdir -p ~/soulfire/jars
cd ~/soulfire/jars

# Define the jar file name
JAR_NAME="SoulFireDedicated-$1.jar"

# Only download if the jar does not exist
if [ ! -f ~/soulfire/jars/$JAR_NAME ]; then
  curl -L -o ~/soulfire/jars/$JAR_NAME "https://github.com/soulfiremc-com/SoulFire/releases/download/$1/$JAR_NAME"
else
  echo "$JAR_NAME already exists, skipping download."
fi

# Prepare rundir
mkdir -p ~/soulfire/rundir
cd ~/soulfire/rundir

# Run SoulFire
java $2 -jar ~/soulfire/jars/$JAR_NAME
