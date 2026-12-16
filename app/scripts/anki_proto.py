"""Small bounded protobuf wire reader for Anki package metadata."""


class ProtoError(ValueError):
    pass


def _varint(data, offset):
    value = 0
    for index in range(10):
        if offset == len(data):
            raise ProtoError('truncated_varint')
        byte = data[offset]
        offset += 1
        if index == 9 and byte > 1:
            raise ProtoError('varint_overflow')
        value |= (byte & 0x7f) << (7 * index)
        if byte < 0x80:
            return value, offset
    raise ProtoError('varint_overflow')


def iter_fields(data):
    offset = 0
    while offset < len(data):
        key, offset = _varint(data, offset)
        number, wire = key >> 3, key & 7
        if not 0 < number < 2 ** 29:
            raise ProtoError('invalid_field')
        if wire == 0:
            value, offset = _varint(data, offset)
        else:
            if wire == 2:
                size, offset = _varint(data, offset)
            elif wire in (1, 5):
                size = 8 if wire == 1 else 4
            else:
                raise ProtoError('unsupported_wire_type')
            end = offset + size
            if end > len(data):
                raise ProtoError('truncated_field')
            value = data[offset:end]
            offset = end
        yield number, wire, value
