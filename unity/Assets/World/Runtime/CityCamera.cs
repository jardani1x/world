using UnityEngine;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace World
{
    /// <summary>
    /// Moves the camera: flying, or walking with feet on the ground and walls that stop you. W A S D or arrows, mouse with the right
    /// button (or any time after Tab), Shift = faster, E and Q = up and down, F = walk or fly, wheel = speed; also a gamepad.
    /// </summary>
    [DisallowMultipleComponent, RequireComponent(typeof(Camera), typeof(CharacterController))]
    public sealed class CityCamera : MonoBehaviour
    {
        [SerializeField, Tooltip("Metres a second")] float walkSpeed = 1.8f;
        [SerializeField] float runSpeed = 7;
        [SerializeField, Tooltip("Metres a second near the ground; higher up it goes faster by itself")] float flySpeed = 14;
        [SerializeField, Tooltip("Degrees for each dot the mouse moves")] float turn = 0.12f;
        [SerializeField] bool walking = true;

        const float EyeHeight = 1.7f;
        CharacterController body;
        City city;
        float compass, pitch, fall, pace = 1;
        bool arrived;

        public bool Walking => walking;

        struct Keys
        {
            public Vector2 Move, Look;
            public float Up, Wheel;
            public bool Fast, Switch, Hold;
        }

        void Awake()
        {
            body = GetComponent<CharacterController>();
            body.height = 1.8f;
            body.radius = 0.3f;
            body.center = new Vector3(0, body.height / 2 - EyeHeight, 0);
            body.stepOffset = 0.4f;
            body.enabled = false;
            Vector3 a = transform.eulerAngles;
            compass = a.y;
            pitch = Mathf.DeltaAngle(0, a.x);
        }

        /// <summary>The town knows where to begin.</summary>
        public void Arrive(City town)
        {
            city = town;
            arrived = false;
            Town.Start s = town.Town.start;
            if (s == null) return;
            compass = s.compass;
            pitch = -4;
            transform.SetPositionAndRotation(town.transform.TransformPoint(new Vector3(s.east, EyeHeight, s.north)), Quaternion.Euler(pitch, compass, 0));
        }

        void Update()
        {
            if (!city || city.Town == null) return;
            if (!arrived)
            {
                if (!city.Ready) return; // no ground yet to stand on
                arrived = true;
                Land();
            }
            Keys k = Read();
            float dt = Mathf.Min(Time.deltaTime, 0.05f);
            compass += k.Look.x;
            pitch = Mathf.Clamp(pitch - k.Look.y, -89, 89);
            transform.rotation = Quaternion.Euler(pitch, compass, 0);
            pace = Mathf.Clamp(pace * Mathf.Pow(1.15f, k.Wheel), 0.2f, 12);
            if (k.Switch)
            {
                walking = !walking;
                Land();
            }
            if (walking) Walk(k, dt);
            else Fly(k, dt);
        }

        void Land()
        {
            fall = 0;
            Vector3 p = transform.position;
            if (walking && Ground(p, out float y)) transform.position = new Vector3(p.x, y + EyeHeight + 0.05f, p.z);
            body.enabled = walking;
        }

        bool Ground(Vector3 p, out float y)
        {
            Vector3 q = city.transform.InverseTransformPoint(p);
            bool there = city.GroundAt(q.x, q.z, out y);
            y += city.transform.position.y;
            return there;
        }

        void Walk(in Keys k, float dt)
        {
            Vector3 v = Quaternion.Euler(0, compass, 0) * new Vector3(k.Move.x, 0, k.Move.y) * (k.Fast ? runSpeed : walkSpeed) * pace;
            fall = body.isGrounded ? -1 : Mathf.Max(-40, fall - 9.81f * dt);
            body.Move(new Vector3(v.x, fall, v.z) * dt);
            // where nothing solid is loaded yet the map still knows how high the ground is
            Vector3 p = transform.position;
            if (!Ground(p, out float y) || p.y >= y + EyeHeight - 0.5f) return;
            body.enabled = false;
            transform.position = new Vector3(p.x, y + EyeHeight, p.z);
            body.enabled = true;
            fall = 0;
        }

        void Fly(in Keys k, float dt)
        {
            Vector3 p = transform.position;
            float floor = Ground(p, out float y) ? y : 0;
            float fast = Mathf.Max(1, (p.y - floor) / 25) * flySpeed * pace * (k.Fast ? 4 : 1);
            p += (transform.rotation * new Vector3(k.Move.x, 0, k.Move.y) + Vector3.up * k.Up) * (fast * dt);
            p.y = Mathf.Clamp(p.y, floor + 0.4f, floor + 3000);
            transform.position = p;
        }

        Keys Read()
        {
            var k = new Keys();
#if ENABLE_INPUT_SYSTEM
            Keyboard b = Keyboard.current;
            if (b != null)
            {
                k.Move = new Vector2(One(b.dKey.isPressed || b.rightArrowKey.isPressed) - One(b.aKey.isPressed || b.leftArrowKey.isPressed),
                    One(b.wKey.isPressed || b.upArrowKey.isPressed) - One(b.sKey.isPressed || b.downArrowKey.isPressed));
                k.Up = One(b.eKey.isPressed || b.spaceKey.isPressed) - One(b.qKey.isPressed || b.leftCtrlKey.isPressed);
                k.Fast = b.leftShiftKey.isPressed || b.rightShiftKey.isPressed;
                k.Switch = b.fKey.wasPressedThisFrame;
                k.Hold = b.tabKey.wasPressedThisFrame;
            }
            Mouse m = Mouse.current;
            if (m != null)
            {
                if (m.rightButton.isPressed || Cursor.lockState == CursorLockMode.Locked) k.Look = m.delta.ReadValue() * turn;
                k.Wheel = Mathf.Clamp(m.scroll.ReadValue().y, -1, 1);
            }
            Gamepad g = Gamepad.current;
            if (g != null)
            {
                k.Move += g.leftStick.ReadValue();
                k.Look += g.rightStick.ReadValue() * (110 * Time.deltaTime);
                k.Up += g.rightTrigger.ReadValue() - g.leftTrigger.ReadValue();
                k.Fast |= g.leftStickButton.isPressed;
                k.Switch |= g.buttonNorth.wasPressedThisFrame;
            }
#elif ENABLE_LEGACY_INPUT_MANAGER
            k.Move = new Vector2(Input.GetAxisRaw("Horizontal"), Input.GetAxisRaw("Vertical"));
            k.Up = One(Input.GetKey(KeyCode.E) || Input.GetKey(KeyCode.Space)) - One(Input.GetKey(KeyCode.Q) || Input.GetKey(KeyCode.LeftControl));
            k.Fast = Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift);
            k.Switch = Input.GetKeyDown(KeyCode.F);
            k.Hold = Input.GetKeyDown(KeyCode.Tab);
            if (Input.GetMouseButton(1) || Cursor.lockState == CursorLockMode.Locked) k.Look = new Vector2(Input.GetAxisRaw("Mouse X"), Input.GetAxisRaw("Mouse Y")) * (turn * 20);
            k.Wheel = Mathf.Clamp(Input.mouseScrollDelta.y, -1, 1);
#endif
            k.Move = Vector2.ClampMagnitude(k.Move, 1);
            k.Up = Mathf.Clamp(k.Up, -1, 1);
            if (k.Hold) Cursor.lockState = Cursor.lockState == CursorLockMode.Locked ? CursorLockMode.None : CursorLockMode.Locked;
            return k;
        }

        static float One(bool pressed) => pressed ? 1 : 0;

        void OnDisable() => Cursor.lockState = CursorLockMode.None;
    }
}
