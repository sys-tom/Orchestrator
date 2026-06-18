# C++ [MIN]
lint: `clang-format -i {f}` → `clang-tidy {f} --` → `cppcheck --enable=all {f}`
memory: 禁止裸 new/delete，必须 unique_ptr / shared_ptr / RAII
cast: 使用 C++ 风格转换(static_cast 等)，禁止 C 风格 (int)x
include: #pragma once，include 顺序：对应h → C标准 → C++标准 → 第三方 → 项目内
modern: 使用 auto, 范围for, constexpr, std::optional, 结构化绑定
build: cmake -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON → cmake --build build
❌ 禁止: 裸 new/delete, C 风格转换, include 循环依赖
