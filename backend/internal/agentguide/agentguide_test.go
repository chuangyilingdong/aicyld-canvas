package agentguide

import (
	"os"
	"strings"
	"testing"
)

func TestGuideMatchesExternalCanvasSkill(t *testing.T) {
	raw, err := os.ReadFile("../../../plugins/beeftv-skills/skills/beeftv-canvas/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	doc := Load()
	if strings.TrimSpace(string(raw))+"\n" != doc.Text {
		t.Fatal("agent.guide content drifted from the external canvas skill")
	}
	if len(doc.ContentHash) != 64 || doc.Name == "" || doc.Version == "" {
		t.Fatalf("invalid guide document: %#v", doc)
	}
}

func TestManagedSkillsMatchOfficialPluginCopies(t *testing.T) {
	skills := ManagedSkills()
	if len(skills) != 5 {
		t.Fatalf("managed skills = %d, want 5", len(skills))
	}
	for _, skill := range skills {
		raw, err := os.ReadFile("../../../plugins/beeftv-skills/skills/" + skill.Name + "/SKILL.md")
		if err != nil {
			t.Fatalf("read official skill %s: %v", skill.Name, err)
		}
		if string(raw) != string(skill.Content) {
			t.Fatalf("managed skill %s drifted from plugin copy", skill.Name)
		}
	}
}
