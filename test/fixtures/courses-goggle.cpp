// The goggles' own course code (kestrel-gnd ar/course.cpp, ar/library.cpp) read what the
// Course Builder wrote: test/courses-goggle-check.mjs builds and runs this.
//   goggle read FILE        each gate as load_course has it, %.17g
//   goggle again IN OUT     loaded and saved again
//   goggle best DIR ID S    Library::set_best, as after a lap; then what list() says of it
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "ar/course.hpp"
#include "ar/library.hpp"
int main(int n, char** v) {
    std::vector<ar::Gate> g;
    std::vector<ar::MarkerGeo> m;
    if (n == 3 && !std::strcmp(v[1], "read")) {
        if (!ar::load_course(v[2], &g, &m)) return 1;
        std::printf("%zu %zu\n", g.size(), m.size());
        for (const ar::Gate& x : g) std::printf("%.17g %.17g %.17g %.17g %.17g %.17g\n", x.lat, x.lon, x.height, x.heading, x.size, x.over);
        return 0;
    }
    if (n == 4 && !std::strcmp(v[1], "again")) return ar::load_course(v[2], &g, &m) && ar::save_course(v[3], g, "", m) ? 0 : 1;
    if (n == 5 && !std::strcmp(v[1], "best")) {
        ar::Library lib(v[2]);
        if (!lib.set_best(v[3], std::atof(v[4]))) return 1;
        for (const ar::CourseInfo& c : lib.list()) std::printf("%s|%s|%d|%.3f|%.1f\n", c.id.c_str(), c.name.c_str(), c.gates, c.best_s, c.length_m);
        return 0;
    }
    return 2;
}
