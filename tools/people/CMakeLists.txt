# Samples movements with ozz-animation (https://github.com/guillaumeblanc/ozz-animation, MIT):
#   cmake -S tools/people -B BUILD -DOZZ=/path/to/ozz-animation && cmake --build BUILD -j && BUILD/sample …
cmake_minimum_required(VERSION 3.24)
project(people CXX)
set(CMAKE_CXX_STANDARD 17)
if(NOT EXISTS "${OZZ}/include/ozz/animation/runtime/sampling_job.h")
  message(FATAL_ERROR "Where is ozz-animation? Add -DOZZ=/path/to/ozz-animation")
endif()
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
# its runtime, without its tools, samples and tests
file(GLOB_RECURSE RUNTIME "${OZZ}/src/base/*.cc" "${OZZ}/src/animation/runtime/*.cc")
add_executable(sample sample.cpp ${RUNTIME})
target_include_directories(sample PRIVATE "${OZZ}/include" "${OZZ}/src")
