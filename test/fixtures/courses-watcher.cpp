// The goggles' own end of the Companion's courses (kestrel-gnd ui/remote_config.cpp, hud/ar_courses_page.cpp),
// for test/courses-goggle-check.mjs, which plays the updater: it leaves a request in DIR/rc/set, sends a line
// here ("armed" and "disarmed" say so, any other has the request looked at), and reads the answer beside it.
//   watcher DIR
#include <cstdio>
#include <iostream>
#include <string>
#include "hud/ar_courses_page.hpp"
#include "ui/model.hpp"
int main(int n, char** v) {
    if (n != 2) return 2;
    const std::string dir = v[1];
    Settings s;
    s.load(dir + "/conf");
    ArCoursesPage page(dir + "/courses");
    bool armed = false;
    page.busy = [&] { return armed ? "not while the aircraft is armed" : ""; };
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
