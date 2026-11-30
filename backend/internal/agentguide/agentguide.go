package agentguide

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"path"
	"strings"
)

//go:embed all:skilldata
var skillFiles embed.FS

const (
	Name    = "aicyld-canvas-agent"
	Version = "1"
)

type Document struct {
	Name          string                 `json:"name"`
	Version       string                 `json:"version"`
	ContentHash   string                 `json:"contentHash"`
	Text          string                 `json:"text"`
	ManagedSkills []ManagedSkillDocument `json:"managedSkills,omitempty"`
}

type ManagedSkillDocument struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

type ManagedSkill struct {
	Name    string
	Content []byte
}

var managedSkillNames = []string{
	"beeftv-canvas",
	"beeftv-h3-prompt",
	"beeftv-climax-first",
	"beeftv-media-review",
	"beeftv-timeline-deliver",
}
var managedSkills []ManagedSkill

func init() {
	managedSkills = make([]ManagedSkill, 0, len(managedSkillNames))
	for _, name := range managedSkillNames {
		raw, err := skillFiles.ReadFile(path.Join("skilldata", name, "SKILL.md"))
		if err != nil {
			panic("agentguide: 缺少嵌入技能 " + name + ": " + err.Error())
		}
		managedSkills = append(managedSkills, ManagedSkill{Name: name, Content: raw})
	}
}

func ManagedSkills() []ManagedSkill {
	out := make([]ManagedSkill, len(managedSkills))
	for index, item := range managedSkills {
		out[index] = ManagedSkill{Name: item.Name, Content: append([]byte(nil), item.Content...)}
	}
	return out
}

func Load() Document {
	text := strings.TrimSpace(mustRead("skilldata/beeftv-canvas/SKILL.md")) + "\n"
	sum := sha256.Sum256([]byte(text))
	skills := ManagedSkills()
	documents := make([]ManagedSkillDocument, 0, len(skills))
	for _, skill := range skills {
		documents = append(documents, ManagedSkillDocument{Name: skill.Name, Content: string(skill.Content)})
	}
	return Document{Name: Name, Version: Version, ContentHash: hex.EncodeToString(sum[:]), Text: text, ManagedSkills: documents}
}

func mustRead(name string) string {
	raw, err := skillFiles.ReadFile(name)
	if err != nil {
		panic(err)
	}
	return string(raw)
}
