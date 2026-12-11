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
// profiles stay untouched; missing built-in profiles are appended, while
// profiles that moved to another built-in owner are removed from the old
// channel so a single model key cannot silently route to two stations.
func mergeMissingBuiltinProfiles(channels []Channel) []Channel {
	defaults := Defaults()
	byID := make(map[string]Channel, len(defaults))
	canonicalOwner := make(map[string]string)
	present := make(map[string]bool, len(channels))
	for _, channel := range channels {
		present[channel.ID] = true
	}
	for _, channel := range defaults {
		byID[channel.ID] = channel
		for _, profile := range channel.ModelProfiles {
			model := profile.Model
			if model == "" {
				continue
			}
			if owner, exists := canonicalOwner[model]; exists && owner != channel.ID {
				canonicalOwner[model] = ""
				continue
			}
			if _, exists := canonicalOwner[model]; !exists {
				canonicalOwner[model] = channel.ID
			}
		}
	}
	for channelIndex := range channels {
		builtin, ok := byID[channels[channelIndex].ID]
		if !ok {
			continue
		}
		moved := make(map[string]bool)
		profiles := make([]ModelProfile, 0, len(channels[channelIndex].ModelProfiles))
		for _, profile := range channels[channelIndex].ModelProfiles {
			owner := canonicalOwner[profile.Model]
			if owner != "" && owner != channels[channelIndex].ID && present[owner] {
				moved[profile.Model] = true
				continue
			}
			profiles = append(profiles, profile)
		}
		if len(moved) > 0 {
			channels[channelIndex].ModelProfiles = profiles
			models := make([]string, 0, len(channels[channelIndex].Models))
			for _, model := range channels[channelIndex].Models {
				if !moved[model] {
					models = append(models, model)
				}
			}
			channels[channelIndex].Models = models
		}
		// Built-in profiles are platform-owned, not operator-owned configuration.
		// Always replace persisted copies with the shipped profile so capability,
		// protocol, endpoint and capabilityConfig repairs reach existing databases.
		// Unknown/operator profiles remain untouched.
		builtinByModel := make(map[string]ModelProfile, len(builtin.ModelProfiles))
		for _, profile := range builtin.ModelProfiles {
			builtinByModel[profile.Model] = profile
		}
		seen := make(map[string]bool, len(channels[channelIndex].ModelProfiles))
		for profileIndex := range channels[channelIndex].ModelProfiles {
			profile := channels[channelIndex].ModelProfiles[profileIndex]
			if replacement, ok := builtinByModel[profile.Model]; ok {
				channels[channelIndex].ModelProfiles[profileIndex] = replacement
				seen[profile.Model] = true
				continue
			}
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
