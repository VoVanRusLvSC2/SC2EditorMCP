// Standalone checks against optional, versioned models. No Windows UI calls.
#include <stdexcept>
#include <string>
#include <Shared/terrain_groups.hpp>
#include <Shared/tab_activation.hpp>
#include <Settings/option_text.hpp>

static void check(bool result) {
  if (!result) throw std::logic_error("model contract failed");
}

#ifdef EXTENDED_MODELS
#include "extended_contracts.hpp"
#endif

struct Terrain {
  unsigned visits = 0;
  unsigned slot7(void *item) {
    ++visits;
    return *static_cast<unsigned *>(item);
  }
};

struct Options {
  unsigned reads = 0, writes = 0, events = 0;
  unsigned load(unsigned, unsigned, std::string &text, unsigned) {
    ++reads;
    text = "a";
    return 0;
  }
  unsigned save(unsigned, unsigned, const std::string &, unsigned) { ++writes; return 0; }
  void event(unsigned, unsigned) { ++events; }
};

struct Window {
  unsigned handle = 7, enumerations = 0, focuses = 0;
  activation::Node *root = nullptr;
  void position(unsigned) {}
  bool accept(unsigned long long) { return false; }
  template<class Visitor> void enumerate(Visitor visit) { ++enumerations; visit(handle); }
  bool check() { return false; }
  unsigned placement() { return 0; }
  bool query() { return false; }
  void show(unsigned) {}
  unsigned lookup(unsigned long long, unsigned) { return 0; }
  void activate(unsigned long long id) { ::check(id == handle); ++focuses; }
};

int main() {
  using namespace editor97563;
  Terrain terrain;
  terrain_groups::CommandPrefix cmd{};
  terrain_groups::Group first{}, last{};
  cmd.groups[0] = &first;
  cmd.groups[7] = &last;
  unsigned value = 5;
  void *items[]{&value};
  first.items = items;
  first.count = 1;
  check(cmd.measure(2, true, terrain) == 87 && terrain.visits == 1);

  Options io;
  options::TextOption text{1, 2, false, true, {}, {}};
  check(text.read(false, 0, io) == "a");
  check(!text.write("a", 0, io));
  const std::string other("a\0b", 3);
  check(text.write(other, 0, io) && !text.write(other, 0, io));
  check(io.reads == 1 && io.writes == 1 && io.events == 1);

  Window tab;
  bool shown = false;
  activation::activate(shown, tab);
  activation::activate(shown, tab);
  check(tab.enumerations == 1 && tab.focuses == 2);
#ifdef EXTENDED_MODELS
  activation::setModule(shown, false, tab);
  activation::setModule(shown, false, tab);
  check(!shown && tab.enumerations == 2);
  activation::setModule(shown, true, tab);
  check(shown && tab.enumerations == 3);
  checks::extended();
#endif
}
