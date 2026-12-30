namespace MatchPulse.Api.Services;

public sealed class DeterministicRng
{
    private uint _state;

    public DeterministicRng(string seed)
    {
        _state = Hash(seed);
        if (_state == 0) _state = 1;
    }

    public static uint Hash(string str)
    {
        uint h = 2166136261u;
        foreach (var ch in str)
        {
            h ^= ch;
            h *= 16777619u;
        }
        return h;
    }

    public double NextDouble()
    {
        _state = unchecked(_state * 1664525u + 1013904223u);
        return _state / 4294967296.0;
    }

    public int NextInt(int maxExclusive) => (int)(NextDouble() * maxExclusive);
}
