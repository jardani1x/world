// Plays movements with ozz-animation and writes down where every bone is, for retarget.py.
//   sample SKELETON.ozz FRAMES OUT.json NAME=CLIP.ozz …
// For each clip FRAMES moments spread evenly over one round: of each bone its turn (quaternion) and place, seen from the ground.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "ozz/animation/runtime/animation.h"
#include "ozz/animation/runtime/local_to_model_job.h"
#include "ozz/animation/runtime/sampling_job.h"
#include "ozz/animation/runtime/skeleton.h"
#include "ozz/base/containers/vector.h"
#include "ozz/base/io/archive.h"
#include "ozz/base/io/stream.h"
#include "ozz/base/maths/simd_math.h"
#include "ozz/base/maths/soa_transform.h"

namespace {
template <typename T>
bool Load(const char* path, T* into) {
  ozz::io::File file(path, "rb");
  if (!file.opened()) {
    std::fprintf(stderr, "cannot open %s\n", path);
    return false;
  }
  ozz::io::IArchive archive(&file);
  if (!archive.TestTag<T>()) {
    std::fprintf(stderr, "%s is something else\n", path);
    return false;
  }
  archive >> *into;
  return true;
}

// the bones of one moment: nine numbers of turn (three axes, columns) and three of place each
void Write(std::FILE* out, const ozz::vector<ozz::math::Float4x4>& models) {
  std::fputc('[', out);
  for (size_t i = 0; i < models.size(); ++i) {
    std::fputs(i ? ",[" : "[", out);
    for (int c = 0; c < 4; ++c) {
      float v[4];
      ozz::math::StorePtrU(models[i].cols[c], v);
      std::fprintf(out, "%s%.5f,%.5f,%.5f", c ? "," : "", v[0], v[1], v[2]);
    }
    std::fputc(']', out);
  }
  std::fputc(']', out);
}
}  // namespace

int main(int argc, char** argv) {
  if (argc < 5) {
    std::fprintf(stderr, "sample SKELETON.ozz FRAMES OUT.json NAME=CLIP.ozz ...\n");
    return 2;
  }
  ozz::animation::Skeleton skeleton;
  if (!Load(argv[1], &skeleton)) return 1;
  const int frames = std::atoi(argv[2]);
  std::FILE* out = std::fopen(argv[3], "w");
  if (!out || frames < 1) return 1;

  ozz::vector<ozz::math::Float4x4> models(skeleton.num_joints());
  const auto model = [&](ozz::span<const ozz::math::SoaTransform> locals) {
    ozz::animation::LocalToModelJob job;
    job.skeleton = &skeleton;
    job.input = locals;
    job.output = ozz::make_span(models);
    return job.Run();
  };
  std::fputs("{\"bones\":[", out);
  for (int i = 0; i < skeleton.num_joints(); ++i) std::fprintf(out, "%s\"%s\"", i ? "," : "", skeleton.joint_names()[i]);
  std::fputs("],\"parents\":[", out);
  for (int i = 0; i < skeleton.num_joints(); ++i) std::fprintf(out, "%s%d", i ? "," : "", skeleton.joint_parents()[i]);
  std::fputs("],\"rest\":", out);
  if (!model(skeleton.joint_rest_poses())) return 1;
  Write(out, models);
  std::fputs(",\"clips\":{", out);

  ozz::vector<ozz::math::SoaTransform> locals(skeleton.num_soa_joints());
  for (int a = 4; a < argc; ++a) {
    const char* eq = std::strchr(argv[a], '=');
    if (!eq) return 2;
    ozz::animation::Animation clip;
    if (!Load(eq + 1, &clip)) return 1;
    if (clip.num_tracks() != skeleton.num_joints()) {
      std::fprintf(stderr, "%s was made for another skeleton\n", eq + 1);
      return 1;
    }
    ozz::animation::SamplingJob::Context context(clip.num_tracks());
    std::fprintf(out, "%s\"%s\":{\"seconds\":%.5f,\"frames\":[", a > 4 ? "," : "", std::string(argv[a], static_cast<size_t>(eq - argv[a])).c_str(), clip.duration());
    for (int f = 0; f < frames; ++f) {
      ozz::animation::SamplingJob job;
      job.animation = &clip;
      job.context = &context;
      job.ratio = static_cast<float>(f) / frames;
      job.output = ozz::make_span(locals);
      if (!job.Run() || !model(ozz::make_span(locals))) return 1;
      if (f) std::fputc(',', out);
      Write(out, models);
    }
    std::fputs("]}", out);
  }
  std::fputs("}}\n", out);
  std::fclose(out);
  return 0;
}
