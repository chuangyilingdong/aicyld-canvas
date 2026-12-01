package platformchannels

import (
	_ "embed"
	"encoding/json"
)

// runninghub-default-channels.json is generated from the RunningHub public
// model registry and pricing snapshot on 2026-12-01. It contains no secrets.
//
//go:embed runninghub-default-channels.json
var runningHubDefaultChannelsJSON []byte

// Defaults returns the active platform channels. The previous ZhenZhen channel
// is intentionally not included.
func Defaults() []Channel {
	var channels []Channel
	if err := json.Unmarshal(runningHubDefaultChannelsJSON, &channels); err != nil {
		panic("invalid embedded RunningHub default channels: " + err.Error())
	}
	for channelIndex := range channels {
		for profileIndex := range channels[channelIndex].ModelProfiles {
			channels[channelIndex].ModelProfiles[profileIndex] = repairKnownProfile(channels[channelIndex].ModelProfiles[profileIndex])
		}
	}
	return channels
}

// mergeMissingBuiltinProfiles keeps persisted platform channel documents
// forward-compatible with shipped model catalogs. Operator keys and custom
// profiles stay untouched; only missing profiles from a matching built-in
// channel are appended.
func mergeMissingBuiltinProfiles(channels []Channel) []Channel {
	defaults := Defaults()
	byID := make(map[string]Channel, len(defaults))
	for _, channel := range defaults {
		byID[channel.ID] = channel
	}
	for channelIndex := range channels {
		builtin, ok := byID[channels[channelIndex].ID]
		if !ok {
			continue
		}
		seen := make(map[string]bool, len(channels[channelIndex].ModelProfiles))
		for _, profile := range channels[channelIndex].ModelProfiles {
			seen[profile.Model] = true
		}
		for _, profile := range builtin.ModelProfiles {
			if seen[profile.Model] {
				continue
			}
			channels[channelIndex].ModelProfiles = append(channels[channelIndex].ModelProfiles, profile)
			seen[profile.Model] = true
		}
	}
	return channels
}
