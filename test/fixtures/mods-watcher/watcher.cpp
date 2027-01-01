// The goggles' own end of the Companion's mods (kestrel-gnd ui/remote_config.cpp, hud/ar_mods_page.cpp, armod/),
// for test/mods-goggle-check.mjs, which plays the updater: it leaves a request in DIR/rc/set, sends a line here
// ("armed", "disarmed", "card in", "card out" and "restart" say so, any other has the request looked at), and
// reads the answer beside it. The mods are read as the goggles read them (hud/osd_ar_menu.cpp).
//   watcher DIR
#include <cstdio>
#include <filesystem>
#include <iostream>
#include <memory>
#include <string>
#include "armod/library.hpp"
#include "armod/program.hpp"
#include "hud/ar_mods_page.hpp"
#include "modhost/host.hpp"
#include "ui/model.hpp"
#ifdef __APPLE__
#include <cstring>
#include <mach-o/dyld.h>
#endif
int main(int n, char** v) {
#ifdef __APPLE__   // (this program is also what runs a mod's script in a process of its own: on Linux that one is built in)
    if (n == 2 && std::strcmp(v[1], armod::kModHostWord) == 0) return modhost::run();
    char me[4096];
    uint32_t size = sizeof(me);
    if (_NSGetExecutablePath(me, &size) == 0) armod::mod_host_file = me;
#endif
    if (n != 2) return 2;
    const std::string dir = v[1], own = dir + "/ar_mods", card = dir + "/card/fpvos/mods";
    std::filesystem::create_directories(card);
    Settings s;
    s.load(dir + "/conf");
    bool armed = false, card_in = true;
    std::string now;
    std::shared_ptr<const armod::Library> lib;
    auto read = [&] {
        if (card_in && !armed) armod::move_mods(own, card);
        auto l = std::make_shared<armod::Library>();
        l->load_builtin();
        l->read_programs(own + "/.programs");
        if (card_in) l->scan(card);
        l->scan(own);
        lib = l;
    };
    read();
    ArModsPage page(own);
    page.card = [&] { return card_in ? card : std::string(); };
    page.busy = [&] { return armed ? "not while the aircraft is armed" : ""; };
    page.mods = [&] { return lib; };
    page.chosen = [&] { return now; };
    page.changed = [&] { read(); };
    page.choose = [&](const std::string& id) {
        if (!id.empty() && !lib->source(armod::Library::kModSlot, id)) return false;
        now = id;
        return true;
    };
    kestrel_ui::remote_config::Watcher w(s, dir + "/rc");
    w.add_files(&page);
    w.publish(kestrel_ui::UiPreferences());
    std::string line;
    for (uint64_t t = 1000000; std::getline(std::cin, line); t += 300000) {
        if (line == "armed" || line == "disarmed") armed = line == "armed";
        else if (line == "card in" || line == "card out") { card_in = line == "card in"; read(); }
        else if (line == "restart") { now.clear(); read(); }
        else w.poll(t);
        std::cerr << "done" << std::endl;
    }
    return 0;
}
