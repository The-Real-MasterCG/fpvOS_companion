// The goggles' own end of the Companion's maps for mods (kestrel-gnd ui/remote_config.cpp, hud/ar_maps_page.cpp),
// for test/maps-goggle-check.mjs, which plays the updater: it leaves a request in DIR/rc/set, sends a line here
// ("armed" and "disarmed" say so, any other has the request looked at), and reads the answer beside it.
//   maps-watcher DIR      the mods are those that came with the goggles, and what is in DIR/mods
#include <iostream>
#include <memory>
#include <string>
#include "armod/library.hpp"
#include "hud/ar_maps.hpp"
#include "hud/ar_maps_page.hpp"
#include "ui/model.hpp"
int main(int n, char** v) {
    if (n != 2) return 2;
    const std::string dir = v[1];
    auto lib = std::make_shared<armod::Library>();
    lib->load_builtin();
    lib->scan(dir + "/mods");
    ArMaps maps;
    maps.keep_in(dir + "/maps", lib);
    Settings s;
    s.load(dir + "/conf");
    ArMapsPage page(maps);
    bool armed = false;
    page.busy = [&] { return armed ? "not while the aircraft is armed" : ""; };
    page.mods = [&] { return std::shared_ptr<const armod::Library>(lib); };
    kestrel_ui::remote_config::Watcher w(s, dir + "/rc");
    w.add_files(&page);
    w.publish(kestrel_ui::UiPreferences());
    std::string line;
    for (uint64_t t = 1000000; std::getline(std::cin, line); t += 300000) {
        if (line == "armed" || line == "disarmed") armed = line == "armed";
        else w.poll(t);
        std::cerr << "done" << std::endl;
    }
    return 0;
}
