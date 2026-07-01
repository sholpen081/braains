/**
 * Binary Network Serializer with Delta Compression
 * Reduces network bandwidth by using binary encoding instead of JSON
 * Implements delta compression to only send changed properties
 * Memory Complexity: O(N) where N is number of tracked entities
 * Bandwidth Reduction: ~60-80% compared to JSON
 */
class NetworkSerializer {
  constructor() {
    this.previousStates = new Map(); // Map<entityId, {x, y, angle, ...}>
    this.entitySchema = {
      player: {
        x: 'float32',
        y: 'float32',
        angle: 'float16',
        size: 'uint8',
        role: 'uint8',
        speed: 'float16'
      },
      projectile: {
        x: 'float32',
        y: 'float32',
        vx: 'float16',
        vy: 'float16',
        angle: 'float16',
        life: 'uint8'
      },
      furniture: {
        id: 'uint16',
        x: 'float32',
        y: 'float32',
        angle: 'float16'
      }
    };
  }

  /**
   * Encode a value according to type
   * @param {DataView} view - DataView to write to
   * @param {number} offset - Byte offset
   * @param {*} value - Value to encode
   * @param {string} type - Type to encode as
   * @returns {number} New offset
   */
  _encodeValue(view, offset, value, type) {
    switch (type) {
      case 'float32':
        view.setFloat32(offset, value, true); // Little-endian
        return offset + 4;
      case 'float16':
        // Float16 approximation
        const f16 = this._floatToFloat16(value);
        view.setUint16(offset, f16, true);
        return offset + 2;
      case 'uint32':
        view.setUint32(offset, value, true);
        return offset + 4;
      case 'uint16':
        view.setUint16(offset, value, true);
        return offset + 2;
      case 'uint8':
        view.setUint8(offset, value);
        return offset + 1;
      case 'int16':
        view.setInt16(offset, value, true);
        return offset + 2;
      case 'int8':
        view.setInt8(offset, value);
        return offset + 1;
      default:
        throw new Error(`Unknown type: ${type}`);
    }
  }

  /**
   * Decode a value according to type
   * @param {DataView} view - DataView to read from
   * @param {number} offset - Byte offset
   * @param {string} type - Type to decode
   * @returns {object} {value, newOffset}
   */
  _decodeValue(view, offset, type) {
    switch (type) {
      case 'float32':
        return { value: view.getFloat32(offset, true), newOffset: offset + 4 };
      case 'float16':
        const f16 = view.getUint16(offset, true);
        return { value: this._float16ToFloat(f16), newOffset: offset + 2 };
      case 'uint32':
        return { value: view.getUint32(offset, true), newOffset: offset + 4 };
      case 'uint16':
        return { value: view.getUint16(offset, true), newOffset: offset + 2 };
      case 'uint8':
        return { value: view.getUint8(offset), newOffset: offset + 1 };
      case 'int16':
        return { value: view.getInt16(offset, true), newOffset: offset + 2 };
      case 'int8':
        return { value: view.getInt8(offset), newOffset: offset + 1 };
      default:
        throw new Error(`Unknown type: ${type}`);
    }
  }

  /**
   * Convert float32 to float16 (half precision)
   * @param {number} f - Float32 value
   * @returns {number} Float16 as uint16
   */
  _floatToFloat16(f) {
    const f32 = new Float32Array([f]);
    const u32 = new Uint32Array(f32.buffer);
    let bits = u32[0];
    
    const sign = (bits >>> 31) << 15;
    const exponent = (bits >>> 23) & 0xFF;
    const mantissa = bits & 0x7FFFFF;
    
    if (exponent === 0) return sign; // Zero or subnormal
    if (exponent === 0xFF) return sign | 0x7C00; // Infinity or NaN
    
    const newExponent = exponent - 127 + 15;
    if (newExponent <= 0) return sign; // Underflow to zero
    if (newExponent >= 31) return sign | 0x7C00; // Overflow to infinity
    
    return sign | (newExponent << 10) | (mantissa >>> 13);
  }

  /**
   * Convert float16 to float32
   * @param {number} f16 - Float16 as uint16
   * @returns {number} Float32 value
   */
  _float16ToFloat(f16) {
    const sign = (f16 >>> 15) << 31;
    const exponent = (f16 >>> 10) & 0x1F;
    const mantissa = f16 & 0x3FF;
    
    if (exponent === 0) {
      if (mantissa === 0) return sign ? -0 : 0; // Zero
      // Subnormal - denormalize
      const m = mantissa / 0x400;
      const f32 = new Float32Array([sign ? -m : m]);
      return f32[0];
    }
    
    if (exponent === 31) {
      if (mantissa === 0) return sign ? -Infinity : Infinity; // Infinity
      return NaN; // NaN
    }
    
    const newExponent = exponent - 15 + 127;
    const bits = sign | (newExponent << 23) | (mantissa << 13);
    const u32 = new Uint32Array([bits]);
    const f32 = new Float32Array(u32.buffer);
    return f32[0];
  }

  /**
   * Serialize entity state with delta compression
   * @param {string} entityType - Type of entity ('player', 'projectile', 'furniture')
   * @param {string} entityId - Entity ID
   * @param {object} currentState - Current entity state
   * @returns {Uint8Array} Binary encoded data
   */
  serializeEntity(entityType, entityId, currentState) {
    const schema = this.entitySchema[entityType];
    if (!schema) throw new Error(`Unknown entity type: ${entityType}`);

    const previousState = this.previousStates.get(entityId);
    const changedFields = [];

    // Determine which fields changed
    for (const [field, type] of Object.entries(schema)) {
      if (!previousState || Math.abs(previousState[field] - currentState[field]) > 0.001) {
        changedFields.push({ field, type, value: currentState[field] });
      }
    }

    // Calculate buffer size
    let bufferSize = 2; // Entity ID (uint16)
    bufferSize += 1; // Changed fields count (uint8)
    for (const { field, type } of changedFields) {
      bufferSize += 1; // Field index (uint8)
      bufferSize += this._getTypeSize(type);
    }

    // Create buffer
    const buffer = new ArrayBuffer(bufferSize);
    const view = new DataView(buffer);
    let offset = 0;

    // Write entity ID
    const idNum = parseInt(entityId.replace(/\D/g, '')) || 0;
    view.setUint16(offset, idNum & 0xFFFF, true);
    offset += 2;

    // Write changed fields count
    view.setUint8(offset, changedFields.length);
    offset += 1;

    // Write changed fields
    const fieldNames = Object.keys(schema);
    for (const { field, type, value } of changedFields) {
      const fieldIndex = fieldNames.indexOf(field);
      view.setUint8(offset, fieldIndex);
      offset += 1;
      offset = this._encodeValue(view, offset, value, type);
    }

    // Update previous state
    this.previousStates.set(entityId, { ...currentState });

    return new Uint8Array(buffer);
  }

  /**
   * Deserialize entity state
   * @param {Uint8Array} data - Binary data
   * @param {string} entityType - Type of entity
   * @returns {object} {entityId, state}
   */
  deserializeEntity(data, entityType) {
    const schema = this.entitySchema[entityType];
    if (!schema) throw new Error(`Unknown entity type: ${entityType}`);

    const view = new DataView(data.buffer);
    let offset = 0;

    // Read entity ID
    const idNum = view.getUint16(offset, true);
    offset += 2;
    const entityId = `entity_${idNum}`;

    // Read changed fields count
    const changedCount = view.getUint8(offset);
    offset += 1;

    // Read changed fields
    const state = {};
    const fieldNames = Object.keys(schema);
    for (let i = 0; i < changedCount; i++) {
      const fieldIndex = view.getUint8(offset);
      offset += 1;
      const fieldName = fieldNames[fieldIndex];
      const fieldType = schema[fieldName];
      const decoded = this._decodeValue(view, offset, fieldType);
      state[fieldName] = decoded.value;
      offset = decoded.newOffset;
    }

    return { entityId, state };
  }

  /**
   * Serialize multiple entities with delta compression
   * @param {string} entityType - Type of entities
   * @param {Map<string, object>} entities - Map of entityId -> state
   * @returns {Uint8Array} Binary encoded data
   */
  serializeEntities(entityType, entities) {
    const entityArrays = [];
    let totalSize = 2; // Entity count (uint16)

    for (const [entityId, state] of entities.entries()) {
      const entityData = this.serializeEntity(entityType, entityId, state);
      entityArrays.push(entityData);
      totalSize += entityData.length;
    }

    const buffer = new ArrayBuffer(totalSize);
    const view = new DataView(buffer);
    let offset = 0;

    // Write entity count
    view.setUint16(offset, entities.size, true);
    offset += 2;

    // Write entity data
    for (const entityData of entityArrays) {
      new Uint8Array(buffer, offset, entityData.length).set(entityData);
      offset += entityData.length;
    }

    return new Uint8Array(buffer);
  }

  /**
   * Deserialize multiple entities
   * @param {Uint8Array} data - Binary data
   * @param {string} entityType - Type of entities
   * @returns {Map<string, object>} Map of entityId -> state
   */
  deserializeEntities(data, entityType) {
    const view = new DataView(data.buffer);
    let offset = 0;

    // Read entity count
    const entityCount = view.getUint16(offset, true);
    offset += 2;

    const entities = new Map();
    for (let i = 0; i < entityCount; i++) {
      // Read entity size (we need to know where each entity ends)
      // For simplicity, we'll parse one entity at a time
      const entityIdNum = view.getUint16(offset, true);
      const changedCount = view.getUint8(offset + 2);
      
      // Calculate entity size
      let entitySize = 3; // ID (2) + count (1)
      const schema = this.entitySchema[entityType];
      const fieldNames = Object.keys(schema);
      for (let j = 0; j < changedCount; j++) {
        const fieldIndex = view.getUint8(offset + 3 + j);
        const fieldType = schema[fieldNames[fieldIndex]];
        entitySize += 1 + this._getTypeSize(fieldType);
      }

      const entityData = new Uint8Array(data.buffer, offset, entitySize);
      const { entityId, state } = this.deserializeEntity(entityData, entityType);
      entities.set(entityId, state);
      offset += entitySize;
    }

    return entities;
  }

  /**
   * Get size of a type in bytes
   * @param {string} type - Type name
   * @returns {number} Size in bytes
   */
  _getTypeSize(type) {
    switch (type) {
      case 'float32':
      case 'uint32':
      case 'int32':
        return 4;
      case 'float16':
      case 'uint16':
      case 'int16':
        return 2;
      case 'uint8':
      case 'int8':
        return 1;
      default:
        return 4;
    }
  }

  /**
   * Clear previous states (call on map reset)
   */
  clear() {
    this.previousStates.clear();
  }

  /**
   * Get statistics
   * @returns {object} Statistics
   */
  getStats() {
    return {
      trackedEntities: this.previousStates.size,
      memoryUsage: this.previousStates.size * 32 // Approximate bytes per state
    };
  }
}

module.exports = { NetworkSerializer };
