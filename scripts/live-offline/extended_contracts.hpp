// Offline state-machine probes for the pinned 97563 model APIs.
// These synthetic callbacks have no editor, filesystem or process access.
#pragma once
#include <Shared/document_finish.hpp>
#include <Shared/tab_batch.hpp>
#include <DataEditor/xml_commit.hpp>
#include <array>
#include <string>

namespace checks {
using namespace editor97563;
struct DocumentEvents {
  std::string log;
  std::array<unsigned, 128> rows{};
  document_finish::Policy policy() const { return {false, false, true}; }
  void prepare() { log += 'P'; }
  unsigned stamp() { return 12; }
  void event93() { log += 'E'; }
  void slot30(unsigned, unsigned) { log += 'S'; }
  unsigned count() { return 2; }
  unsigned& fixed(unsigned i) { return rows.at(i); }
  unsigned& dynamic(unsigned i) { return rows.at(126 + i); }
  void notify5D9150() { log += 'N'; }
};

struct HistoryEvents {
  using Batch = scene_history::Batch;
  using Action = scene_history::Action;
  Batch batch[4]{};
  unsigned created = 0, released = 0;
  Batch* create() { check(created < 4); return &batch[created++]; }
  Batch* create(std::uint64_t, const char*) { return create(); }
  void rename(Batch*) { throw std::logic_error("unexpected rename"); }
  void release(Batch*) { ++released; }
  Action* execute(Action*) { throw std::logic_error("unexpected empty batch action"); }
  void append(Batch*, Action*) { throw std::logic_error("unexpected append"); }
  unsigned mask(Action*) { return 0; }
};

inline void history() {
  using namespace scene_history;
  History h{};
  HistoryEvents ops;
  Batch *front[2]{}, *back[2]{};
  h.first.entries = front;
  h.second.entries = back;
  h.first.capacity = h.second.capacity = 2;
  U depth = 0;
  auto* group = begin(h, depth, ops);
  check(group && begin(h, depth, ops) == group && depth == 2);
  end(h, depth, ops);
  check(latest(h) == group && ops.released == 0);
  end(h, depth, ops);
  check(depth == 0 && !latest(h) && ops.released == 1);
  check(h.transfer(true, ops) == 0 && h.transfer(false, ops) == 0);
  // A new outer group invalidates a previous redo branch.
  back[0] = &ops.batch[0];
  h.second.count = h.second.next = h.second.sequence = 1;
  begin(h, depth, ops);
  check(!back[0] && h.second.count == 0 && ops.released == 2);
  end(h, depth, ops);
  check(ops.released == 3);
}

struct XmlEvents {
  unsigned openError, writeError;
  std::string log;
  void initHandle() { log += 'I'; }
  unsigned openFile(unsigned) { log += 'O'; return openError; }
  unsigned writeFile(bool backup) { log += backup ? 'B' : 'W'; return writeError; }
  void closeFile() { log += 'C'; }
  void dropHandle() { log += 'D'; }
};

inline void extended() {
  history();
  DocumentEvents immediate, deferred;
  document_finish::State doc{};
  immediate.rows.fill(7);
  document_finish::finish(doc, immediate, true, true);
  check(immediate.log == "PEN" && !immediate.rows.front() && !immediate.rows.back());
  document_finish::finish(doc, deferred, false, true);
  check(deferred.log == "PS");
  XmlEvents openFailure{2, 0}, writeFailure{0, 3}, backup{0, 0};
  check(xml_commit::stage(openFailure, false) == 2 && openFailure.log == "IOD");
  check(xml_commit::stage(writeFailure, false) == 3 && writeFailure.log == "IOWCD");
  check(xml_commit::stage(backup, true) == 0 && backup.log == "IOBCD");
}
}
